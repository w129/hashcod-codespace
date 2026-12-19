//! Hashcod · Jupyter at `/jupyter` and `/jupyter/*`, moved from jupyter-app.php (with jupyter-account-storage.php and
//! jupyter-plugin-catalog.php for its two API paths, and `raasChargeEntry` from platform-raas-lib.php).
//!
//! A page outside /api/: the handler runs router.php's steps itself (`browser_apps::page_prelude`, listed in
//! `routes::self_prelude`). Then `jupyterAppServe`: GET/HEAD only except the two API paths (405), the platform period
//! and the Jupyter MFA add-on (skipped with `HASHCOD_JUPYTER_OPEN=1`), the peak-hours guard on the entry pages, then:
//!
//! - `/jupyter/api/account-storage` (`jupyterStorageServe`): the account's binding (GET), and the checks of a storage
//!   operation (session, origin, content type, binding, size, JSON, operation and key). The operation itself runs on
//!   the shared PostgreSQL store (`hc_kv`): `Step::Php` when that store is configured; without it PHP answers 503,
//!   and so does this.
//! - `/jupyter/api/plugin-catalog` (`jupyterPluginCatalogServe`): the same checks, the write rate limit and the card's
//!   validation; reading or writing the catalog is the same shared store (`Php`, or 503 without it). A card with an
//!   icon is left to PHP (`getimagesizefromstring`).
//! - `/jupyter` → 302 `/jupyter/`; the "not built" 503; `/jupyter/` → 302 `lab/index.html`; the file (a folder's
//!   `index.html`), with Jupyter's headers, the SHA-256 of the page's inline scripts in its CSP, the sandboxed preview
//!   frame, `Service-Worker-Allowed`; an app page (`/jupyter/<app>/index.html`, GET) opens a RaaS access window
//!   (`raasChargeEntry('m-jupyter')`: entry file, monthly counter, journal) or answers 402 past the spending limit.
//!
//! `Step::Php`, decided before anything runs: what needs the shared store (above), a path that decodes to a NUL byte,
//! files over `app_files::MAX_FILE`, pages over 1 MiB (PCRE's limits on the inline-script search are not reproduced),
//! an app page whose RaaS charge would go to Redis or the shared store, and whatever the shared steps leave to PHP.
//! The period and add-on checks and the RaaS files that exist already are asked first on a copy of the request
//! (`guards_need_php`, `charge_needs_php`); only a month's counter file that `raasRecordClick` would read in a way
//! `core::raas` does not reproduce can still hand the request to PHP after the bootstrap counted it.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::browser_apps::{addon_guard, get_or_head, guards_need_php, not_allowed, page_prelude, under};
use crate::core::platform_access;
use crate::core::app_files::{self as af};
use crate::core::raas::{self, Catalog};
use crate::core::raas_ledger::{self as ledger, JournalSlot};
use crate::core::raas_php as php;
use crate::core::router_steps::{php_intval, php_trim, server_var, with_default_content_type};
use crate::core::{auth, env, gates, peak, phpjson, security, Ctx, Reply, Step};
use crate::{step, State};

const PREFIX: &str = "/jupyter/";
const STORAGE: &str = "/jupyter/api/account-storage";
const CATALOG: &str = "/jupyter/api/plugin-catalog";
const STORAGE_FILE_LIMIT: usize = 12 * 1024 * 1024;
const CATALOG_LIMIT: usize = 2_000_000;
const MAX_PAGE: u64 = 1024 * 1024;

pub fn route_for(path: &str) -> Option<super::Route> {
    let uri = gates::sync_path(path);
    if !under(&uri, "/jupyter") {
        return None;
    }
    let max_body = match uri.as_str() {
        STORAGE => STORAGE_FILE_LIMIT + 1,
        CATALOG => CATALOG_LIMIT + 1,
        _ => 65536,
    };
    Some(super::Route { handler: handle, max_body })
}

/// For `routes::self_prelude`.
pub fn self_prelude(path: &str) -> bool {
    under(&gates::sync_path(path), "/jupyter")
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(serve(state, ctx))
}

/* ------------------------------------------------------------ files ------------------------------------------------------------ */

/// `jupyterAppRoot()`.
fn app_root(ctx: &Ctx) -> Vec<u8> {
    match std::env::var_os("HASHCOD_JUPYTER_DIR").filter(|v| !v.is_empty() && v != "0") {
        Some(v) => std::os::unix::ffi::OsStrExt::as_bytes(v.as_os_str()).to_vec(),
        None => af::join(&ctx.env.app_dir, b"jupyter"),
    }
}

enum FilePlan {
    Redirect(&'static str),
    Unbuilt,
    NotFound,
    Php,
    File { file: PathBuf, preview: bool, charge: bool },
}

fn file_plan(ctx: &Ctx, uri: &str) -> FilePlan {
    if uri == "/jupyter" {
        return FilePlan::Redirect(PREFIX);
    }
    let Some(root) = af::realpath(&app_root(ctx)).filter(|r| r.join("index.html").is_file()) else { return FilePlan::Unbuilt };
    let mut rel = af::rawurldecode(&uri.as_bytes()[PREFIX.len()..]);
    if rel.contains(&0) {
        return FilePlan::Php; // realpath() refuses a NUL byte with an error
    }
    let preview = rel == b"web-preview-frame";
    if preview {
        rel = b"extensions/@hashcod/jupyter-formats/static/web-preview/frame.html".to_vec();
    }
    if rel.is_empty() {
        return FilePlan::Redirect("/jupyter/lab/index.html");
    }
    let mut file = af::realpath(&af::join(&root, &rel));
    if let Some(f) = file.as_ref().filter(|f| f.is_dir()) {
        file = af::realpath(&af::join(f, b"index.html"));
    }
    let Some(file) = file.filter(|f| f.is_file() && af::inside(f, &root)) else { return FilePlan::NotFound };
    let ext = af::ext_lower(&file);
    let size = af::filesize(&file);
    if (ext == "html" && size > MAX_PAGE) || (ctx.method.as_str() != "HEAD" && size > af::MAX_FILE) {
        return FilePlan::Php;
    }
    let charge = ext == "html"
        && !preview
        && ctx.method.as_str() == "GET"
        && af::file_basename(&file) == b"index.html"
        && file.parent().and_then(Path::parent) == Some(root.as_path());
    FilePlan::File { file, preview, charge }
}

fn mime(ext: &str) -> &'static str {
    match ext {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "ipynb" | "map" => "application/json; charset=utf-8",
        "webmanifest" => "application/manifest+json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "eot" => "application/vnd.ms-fontobject",
        "wasm" => "application/wasm",
        "txt" | "yaml" | "yml" | "py" => "text/plain; charset=utf-8",
        "whl" => "application/zip",
        _ => "application/octet-stream",
    }
}

/// `jupyterAppHeaders($type, $html, $inlineHashes)`.
fn app_headers(r: &mut Reply, mime: &str, html: bool, hashes: &str) {
    r.header("Content-Type", mime);
    r.header("X-Content-Type-Options", "nosniff");
    r.header("Referrer-Policy", "same-origin");
    r.header("Cross-Origin-Resource-Policy", "same-origin");
    r.header("Cache-Control", if html { "no-cache" } else { "public, max-age=3600" });
    r.header(
        "Content-Security-Policy",
        format!(
            "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'{hashes} https://cdn.jsdelivr.net; worker-src 'self' blob:; connect-src 'self' https://cdn.jsdelivr.net https://pypi.org https://files.pythonhosted.org https://proxy.golang.org https://sum.golang.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self' blob:; frame-ancestors 'self'; form-action 'self'; base-uri 'self'; object-src 'none'"
        ),
    );
}

fn word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn ci_at(s: &[u8], i: usize, needle: &[u8]) -> bool {
    s.len() >= i + needle.len() && s[i..i + needle.len()].eq_ignore_ascii_case(needle)
}

/// `preg_match_all('~<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>~is', $html, $m)`: the inline scripts' bodies.
pub fn inline_scripts(s: &[u8]) -> Vec<&[u8]> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        if !ci_at(s, i, b"<script") {
            i += 1;
            continue;
        }
        let start = i + 7;
        let gt = s[start..].iter().position(|&b| b == b'>').map(|p| start + p);
        let run_end = gt.unwrap_or(s.len());
        // (?![^>]*\bsrc=): no "src=" at a word boundary anywhere before the first '>'.
        let has_src = (start..=run_end).any(|j| j > 0 && !word(s[j - 1]) && ci_at(s, j, b"src=") && j + 4 <= run_end);
        let Some(gt) = gt.filter(|_| !has_src) else {
            i += 1;
            continue;
        };
        let body_start = gt + 1;
        let close = (body_start..s.len()).find(|&k| ci_at(s, k, b"</script>"));
        match close {
            Some(k) => {
                out.push(&s[body_start..k]);
                i = k + 9;
            }
            None => i += 1,
        }
    }
    out
}

/// The CSP sources of a page's inline scripts (`'sha256-…'` of each distinct non-blank body).
pub fn inline_hashes(html: &[u8]) -> String {
    use base64::Engine;
    use sha2::Digest;
    let mut seen: Vec<&[u8]> = Vec::new();
    let mut out = String::new();
    for code in inline_scripts(html) {
        if seen.contains(&code) {
            continue;
        }
        seen.push(code);
        let blank = code.iter().all(|b| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b'\0' | b'\x0B'));
        if !blank {
            out.push_str(&format!(" 'sha256-{}'", base64::engine::general_purpose::STANDARD.encode(sha2::Sha256::digest(code))));
        }
    }
    out
}

/* ------------------------------------------------------------ RaaS ------------------------------------------------------------ */

const BUTTON: &str = "m-jupyter";

/// `raasChargeEntry('m-jupyter')`: `Some(limit)` where the account's spending limit refuses a new entry
/// (`RaasBudgetExceeded`), `None` otherwise (charged, or a window already open).
fn charge_entry(ctx: &mut Ctx) -> Step<Option<Option<f64>>> {
    if !raas::stores_reachable() {
        return Step::Php;
    }
    let app = ctx.env.app_dir.clone();
    let buckets = step!(raas::session_buckets(ctx));
    let visitor = step!(auth::visitor_id(ctx));
    let bucket = buckets.first().cloned().unwrap_or_else(|| visitor.clone());
    let catalog = step!(Catalog::load(&app));
    let mut all = vec![visitor];
    all.extend(buckets.iter().cloned());
    let allowed = step!(raas::budget_allows(&app, &catalog, &all, &bucket, BUTTON));
    let journal = if buckets.is_empty() { None } else { Some((step!(php::access_key(&ctx.env)), step!(ledger::journal_owner(ctx)))) };
    let Ok(mut fh) = php::Locked::open(&raas::dir(&app).join(format!("{bucket}.{BUTTON}.entry"))) else { return Step::Go(None) };
    let entry = String::from_utf8_lossy(&fh.read_all()).into_owned();
    let now = auth::now();
    let expires = match entry.strip_prefix("expires:") {
        Some(rest) => php_intval(&json!(rest)),
        None => php_intval(&json!(entry)).saturating_add(1800),
    };
    if now < expires {
        return Step::Go(None);
    }
    if !allowed {
        drop(fh);
        return Step::Go(Some(step!(raas::budget_get(&app, &bucket)).limit));
    }
    // A journal that already exists is read now, so that nothing below can still hand the request to PHP once the
    // entry is written (a new journal file starts empty and cannot).
    let slot_early = match &journal {
        Some((key, owner)) if journal_exists(&app, owner) => Some(step!(JournalSlot::prepare(&app, key, owner))),
        _ => None,
    };
    step!(raas::record_click(&app, &catalog, &bucket, BUTTON));
    fh.replace(format!("expires:{}", now + raas::ENTRY_WINDOW).as_bytes());
    drop(fh);
    if let Some((key, owner)) = journal {
        let slot = match slot_early {
            Some(s) => s,
            None => match JournalSlot::prepare(&app, &key, &owner) {
                Step::Go(s) => s,
                _ => None,
            },
        };
        if let Some(slot) = slot {
            slot.append("raas", &format!("Entró a {}", catalog.label(BUTTON).unwrap_or("")), catalog.price(BUTTON));
        }
    }
    Step::Go(None)
}

/// Whether the charge would hand the request to PHP at a step `core::raas` does not reproduce, asked on a copy of the
/// request and only from files that exist already (so nothing is created): the secret, the prices, the limit, the
/// month's counters and an existing journal.
fn charge_needs_php(ctx: &Ctx) -> bool {
    let mut probe = platform_access::probe_copy(ctx);
    let app = ctx.env.app_dir.clone();
    let check = |probe: &mut Ctx| -> Step<()> {
        let buckets = step!(raas::session_buckets(probe));
        if !buckets.is_empty() {
            step!(php::access_key(&probe.env));
            let owner = step!(ledger::journal_owner(probe));
            if journal_exists(&app, &owner) {
                step!(JournalSlot::prepare(&app, &step!(php::access_key(&probe.env)), &owner));
            }
        }
        if app.join("data_storage/platform-raas").is_dir() {
            let visitor = step!(auth::visitor_id(probe));
            let bucket = buckets.first().cloned().unwrap_or_else(|| visitor.clone());
            let catalog = step!(Catalog::load(&app));
            let mut all = vec![visitor];
            all.extend(buckets);
            step!(raas::budget_allows(&app, &catalog, &all, &bucket, BUTTON));
            step!(raas::budget_get(&app, &bucket));
        }
        Step::Go(())
    };
    matches!(check(&mut probe), Step::Php)
}

/// Whether `pjFile($owner)` exists already (without creating its folder).
fn journal_exists(app: &Path, owner: &str) -> bool {
    app.join("data_storage/platform-journal").join(format!("{}.jsonl", php::sha256_hex(owner.as_bytes()))).exists()
}

fn budget_page(mut r: Reply, limit: Option<f64>) -> Reply {
    r.status = 402;
    r.header("Content-Type", "text/html; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'");
    let amount = php::number_format(limit.unwrap_or(0.0), 2, ".", ",");
    r.body = format!(
        "<!doctype html><html lang=\"es\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Límite de gasto</title><body style=\"margin:0;display:grid;place-items:center;min-height:100vh;font:15px/1.5 system-ui,sans-serif;background:#fafafa;color:#18181b\"><main style=\"max-width:360px;padding:24px;text-align:center\"><h1 style=\"font-size:18px;margin:0 0 8px\">Llegaste a tu límite de gasto</h1><p style=\"margin:0;color:#52525b\">Esta entrada a Jupyter MFA pasaría el límite del mes que guardaste (US${amount}). Súbelo en «Tu límite», en la pantalla principal, para entrar.</p></main></body></html>"
    )
    .into_bytes();
    r
}

/* ------------------------------------------------------------ API helpers ------------------------------------------------------------ */

fn json_reply(mut r: Reply, status: u16, body: &Value) -> Reply {
    r.status = status;
    r.body = phpjson::encode(body, phpjson::UNICODE_SLASHES);
    r
}

fn err(r: Reply, status: u16, message: &str) -> Reply {
    json_reply(r, status, &json!({"error": message}))
}

/// `jupyterStorageServe`/`jupyterPluginCatalogServe`'s POST check: the origin, `Sec-Fetch-Site` and a JSON body.
fn post_allowed(ctx: &Ctx) -> bool {
    let ctype = ctx.header("content-type").unwrap_or_default();
    let base = php_trim(ctype.split(';').next().unwrap_or("")).to_ascii_lowercase();
    auth::origin_allowed(ctx) && server_var(ctx, "HTTP_SEC_FETCH_SITE").as_deref() != Some("cross-site") && base == "application/json"
}

/// `hash('sha256', 'jupyter-account:' . $uid)`.
fn binding(uid: &str) -> String {
    gates::sha256_hex(format!("jupyter-account:{uid}").as_bytes())
}

/// `json_decode($raw, ...)`: `Some(value)` where PHP decodes it, `None` where it throws or decodes `null`.
/// `objects`: decoding to `stdClass`, which also refuses a property name that starts with a NUL byte.
fn decode(raw: &[u8], objects: bool) -> Step<Option<Value>> {
    let v = step!(php::decode(raw));
    fn nul_key(v: &Value) -> bool {
        match v {
            Value::Object(m) => m.iter().any(|(k, x)| k.starts_with('\0') || nul_key(x)),
            Value::Array(a) => a.iter().any(nul_key),
            _ => false,
        }
    }
    Step::Go(v.filter(|v| !(objects && nul_key(v))))
}

/// What a store operation or catalog request answers once its checks pass: the shared store's (`Php`), or the 503
/// PHP gives when no store is configured.
fn store_or(r: Reply, message: &str) -> Step<Reply> {
    if env::shared_kv_enabled() {
        return Step::Php;
    }
    Step::Go(err(r, 503, message))
}

/* ------------------------------------------------------------ account storage ------------------------------------------------------------ */

/// `jupyterStorageOperation`'s checks before it opens the store: `true` when the operation is valid.
fn storage_op_valid(body: &serde_json::Map<String, Value>) -> bool {
    let s = |k: &str| body.get(k).and_then(Value::as_str);
    let (Some(store), Some(op)) = (s("store"), s("op")) else { return false };
    if !["files", "checkpoints", "counters"].contains(&store) || !["get", "put", "remove", "clear", "keys", "list", "next"].contains(&op) {
        return false;
    }
    if (store == "counters" && !["next", "clear"].contains(&op)) || (store != "counters" && op == "next") || (op == "list" && store != "files") {
        return false;
    }
    let key = match body.get("key") {
        None | Some(Value::Null) => "",
        Some(Value::String(k)) => k.as_str(),
        Some(_) => return false,
    };
    if key.len() > 512 || key.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return false;
    }
    if ["get", "put", "remove", "next"].contains(&op) && key.is_empty() {
        return false;
    }
    !(op == "next" && !["file", "directory", "notebook"].contains(&key))
}

/// What a JSON API path answers, before the headers sent so far are put under it.
enum Out {
    /// `{"error": message}` with this status (`allow`: the 405's `Allow: GET, POST`).
    Err(u16, &'static str, bool),
    /// 200 with this body.
    Ok(Value),
    /// The shared store's answer (`Php`), or PHP's 503 with this message where no store is configured.
    Store(&'static str),
    /// A catalog POST past the origin check: the write rate limit for this account, then the size, then `valid`.
    Post { owner: String, valid: bool },
}

impl Out {
    /// Whether PHP must answer (the shared store, decided before anything runs).
    fn needs_php(&self) -> bool {
        match self {
            Out::Store(_) => env::shared_kv_enabled(),
            Out::Post { valid, .. } => *valid && env::shared_kv_enabled(),
            _ => false,
        }
    }
}

fn render(ctx: &mut Ctx, out: Out) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    match out {
        Out::Err(status, message, allow) => {
            if allow {
                r.header("Allow", "GET, POST");
            }
            Step::Go(err(r, status, message))
        }
        Out::Ok(v) => Step::Go(json_reply(r, 200, &v)),
        Out::Store(message) => store_or(r, message),
        Out::Post { owner, valid } => {
            ctx.out = r;
            let limit = step!(security::rate_allow_sliding(ctx, &format!("jupyter_plugin_write_{owner}"), 24, 60, None));
            let r = std::mem::take(&mut ctx.out);
            if !limit.allowed {
                return Step::Go(err(r, 429, "Espera un minuto antes de volver a publicar."));
            }
            if ctx.body.len() > CATALOG_LIMIT {
                return Step::Go(err(r, 413, "La ficha supera el tamaño permitido."));
            }
            if !valid {
                return Step::Go(err(r, 400, "Revisa los datos de la ficha y el tamaño del Markdown (máximo 512 KB)."));
            }
            store_or(r, "El catálogo compartido no está disponible.")
        }
    }
}

/// `jupyterStorageServe()` after its two headers (it has no side effect before the store).
fn storage(ctx: &Ctx) -> Step<Out> {
    let method = ctx.method.as_str();
    if method != "GET" && method != "POST" {
        return Step::Go(Out::Err(405, "Método no permitido.", true));
    }
    if std::env::var("HASHCOD_DESKTOP").as_deref() == Ok("1") && method == "GET" {
        return Step::Go(Out::Ok(json!({"mode": "desktop"})));
    }
    let session = step!(auth::auth_session(ctx));
    let Some(session) = session.filter(|s| s.guest_until == 0) else { return Step::Go(Out::Err(401, "Inicia sesión con tu cuenta de Hashcod.", false)) };
    let bind = binding(&session.uid);
    if method == "GET" {
        return Step::Go(Out::Ok(json!({"mode": "account", "workspace": bind})));
    }
    if !post_allowed(ctx) {
        return Step::Go(Out::Err(403, "Origen no permitido.", false));
    }
    if server_var(ctx, "HTTP_X_HASHCOD_JUPYTER_WORKSPACE").unwrap_or_default() != bind {
        return Step::Go(Out::Err(409, "La cuenta cambió. Recarga Jupyter MFA antes de continuar.", false));
    }
    if ctx.body.len() > STORAGE_FILE_LIMIT {
        return Step::Go(Out::Err(413, "El archivo supera el límite de 12 MiB por operación.", false));
    }
    let valid = match step!(decode(&ctx.body, true)) {
        Some(Value::Object(body)) => storage_op_valid(&body),
        _ => false,
    };
    if !valid {
        return Step::Go(Out::Err(400, "Operación de almacenamiento inválida.", false));
    }
    Step::Go(Out::Store("El almacenamiento de tu cuenta no está disponible."))
}

/* ------------------------------------------------------------ plugin catalog ------------------------------------------------------------ */

/// `$array[$key] ?? null` for a decoded PHP array (`null` counts as missing).
fn field<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    crate::core::router_steps::php_index(v, key).filter(|x| !x.is_null())
}

/// `jupyterPluginText($input, $key, $bytes, $required)`.
fn text_ok(input: &Value, key: &str, bytes: usize, required: bool) -> bool {
    match field(input, key) {
        None => !required,
        Some(Value::String(s)) => s.len() <= bytes && !(required && php_trim(s).is_empty()),
        Some(_) => false,
    }
}

/// `array_is_list()` of a decoded JSON value.
fn is_list(v: &Value) -> bool {
    match v {
        Value::Array(_) => true,
        Value::Object(m) => m.keys().enumerate().all(|(i, k)| *k == i.to_string()),
        _ => false,
    }
}

/// `jupyterPluginEntry($input)`: `Go(true)` valid, `Go(false)` invalid (400), `Php` for an icon (PHP reads the image).
fn entry_valid(input: &Value) -> Step<bool> {
    if !text_ok(input, "sourcePath", 512, true) {
        return Step::Go(false);
    }
    let path = field(input, "sourcePath").and_then(Value::as_str).unwrap_or("");
    let lower = path.to_ascii_lowercase();
    if !(lower.ends_with(".md") || lower.ends_with(".markdown")) {
        return Step::Go(false);
    }
    if !text_ok(input, "icon", 699_100, false) {
        return Step::Go(false);
    }
    if field(input, "icon").and_then(Value::as_str).is_some_and(|i| !i.is_empty()) {
        return Step::Php;
    }
    let card = field(input, "repoCard").cloned().unwrap_or(Value::Array(Vec::new()));
    let card = match card {
        Value::Object(m) => Value::Object(m),
        Value::Array(_) => Value::Object(Default::default()), // a list's integer keys never match the card's names
        _ => return Step::Go(false),
    };
    for key in ["variant", "language", "languageColor", "license", "updatedAt"] {
        if !text_ok(&card, key, 256, false) {
            return Step::Go(false);
        }
    }
    for key in ["stars", "forks"] {
        if field(&card, key).is_some_and(|v| !v.as_i64().is_some_and(|n| n >= 0)) {
            return Step::Go(false);
        }
    }
    for key in ["isArchived", "isFork"] {
        if field(&card, key).is_some_and(|v| !v.is_boolean()) {
            return Step::Go(false);
        }
    }
    if let Some(topics) = field(&card, "topics") {
        let items: Vec<&Value> = match topics {
            Value::Array(a) => a.iter().collect(),
            Value::Object(m) => m.values().collect(),
            _ => return Step::Go(false),
        };
        if !is_list(topics) || items.len() > 50 || items.iter().any(|t| !t.as_str().is_some_and(|s| s.len() <= 128)) {
            return Step::Go(false);
        }
    }
    Step::Go(text_ok(input, "title", 480, true) && text_ok(input, "description", 4000, false) && text_ok(input, "markdown", 512 * 1024, false))
}

/// Whether a catalog POST's body is a valid write (else 400); `Php` for a card with an icon.
fn catalog_post_valid(ctx: &Ctx) -> Step<bool> {
    let Some(data) = step!(decode(&ctx.body, false)) else { return Step::Go(false) };
    let action = field(&data, "action").and_then(Value::as_str).unwrap_or("");
    let id = match field(&data, "id") {
        None => "",
        Some(Value::String(s)) => s.as_str(),
        Some(_) => return Step::Go(false),
    };
    let id_ok = id.is_empty() || (id.len() == 32 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
    let action_ok = ["put", "remove"].contains(&action) && field(&data, "action").is_some_and(Value::is_string);
    if !action_ok || !id_ok || (action == "remove" && id.is_empty()) {
        return Step::Go(false);
    }
    if action == "put" {
        let Some(entry) = field(&data, "entry").filter(|e| e.is_object() || e.is_array()) else { return Step::Go(false) };
        return entry_valid(entry);
    }
    Step::Go(true)
}

/// `jupyterPluginCatalogServe()` after its two headers, without its one side effect (the write rate limit, which
/// `render` applies for `Out::Post`).
fn catalog(ctx: &Ctx) -> Step<Out> {
    let method = ctx.method.as_str();
    if method != "GET" && method != "POST" {
        return Step::Go(Out::Err(405, "Método no permitido.", true));
    }
    let session = step!(auth::auth_session(ctx));
    let Some(session) = session.filter(|s| s.guest_until == 0) else { return Step::Go(Out::Err(401, "Inicia sesión con tu cuenta.", false)) };
    if server_var(ctx, "HTTP_X_HASHCOD_JUPYTER_WORKSPACE").unwrap_or_default() != binding(&session.uid) {
        return Step::Go(Out::Err(409, "La cuenta cambió. Recarga Jupyter MFA.", false));
    }
    if method == "GET" {
        return Step::Go(Out::Store("El catálogo compartido no está disponible."));
    }
    if !post_allowed(ctx) {
        return Step::Go(Out::Err(403, "Origen no permitido.", false));
    }
    let valid = if ctx.body.len() > CATALOG_LIMIT { false } else { step!(catalog_post_valid(ctx)) };
    Step::Go(Out::Post { owner: session.uid, valid })
}

/* ------------------------------------------------------------ serve ------------------------------------------------------------ */

enum Plan {
    NotAllowed,
    Api(Out),
    File(FilePlan),
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let uri = gates::sync_path(&ctx.path);
    // Everything below the guards is worked out first (it reads only the request and files): what PHP must answer
    // goes to it before anything runs.
    let plan = if uri == STORAGE || uri == CATALOG {
        let out = step!(if uri == STORAGE { storage(ctx) } else { catalog(ctx) });
        if out.needs_php() {
            return Step::Php;
        }
        Plan::Api(out)
    } else if !get_or_head(ctx) {
        Plan::NotAllowed
    } else {
        match file_plan(ctx, &uri) {
            FilePlan::Php => return Step::Php,
            FilePlan::File { charge: true, .. } if !raas::stores_reachable() || charge_needs_php(ctx) => return Step::Php,
            p => Plan::File(p),
        }
    };
    if !matches!(plan, Plan::NotAllowed) && std::env::var("HASHCOD_JUPYTER_OPEN").as_deref() != Ok("1") && guards_need_php(state, ctx, Some(("jupyter", "Jupyter MFA"))).await {
        return Step::Php;
    }

    step!(page_prelude(state, ctx).await);
    if matches!(plan, Plan::NotAllowed) {
        return Step::Go(with_default_content_type(not_allowed(ctx, "GET, HEAD")));
    }
    if std::env::var("HASHCOD_JUPYTER_OPEN").as_deref() != Ok("1") {
        step!(crate::core::router_steps::period_guard(state, ctx, false, true).await);
        if let Some(refusal) = step!(addon_guard(ctx, "jupyter", "Jupyter MFA")) {
            return Step::Go(refusal);
        }
    }
    if entry_page(&uri) {
        step!(peak::guard(ctx).await);
    }
    match plan {
        Plan::Api(out) => {
            ctx.out.header("Content-Type", "application/json; charset=utf-8");
            ctx.out.header("Cache-Control", "no-store, private");
            render(ctx, out)
        }
        Plan::File(fp) => match file_reply(ctx, fp) {
            Step::Go(r) => Step::Go(with_default_content_type(r)),
            other => other,
        },
        Plan::NotAllowed => Step::Php,
    }
}

/// `preg_match('#^/jupyter/[a-z]+/(?:index\.html)?$#D', $uri)`.
fn entry_page(uri: &str) -> bool {
    let Some(rest) = uri.strip_prefix(PREFIX) else { return false };
    let letters = rest.bytes().take_while(u8::is_ascii_lowercase).count();
    letters > 0 && rest.as_bytes().get(letters) == Some(&b'/') && matches!(&rest[letters + 1..], "" | "index.html")
}

fn file_reply(ctx: &mut Ctx, fp: FilePlan) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    let head = ctx.method.as_str() == "HEAD";
    match fp {
        FilePlan::Redirect(to) => {
            r.status = 302;
            r.header("Location", to);
            Step::Go(r)
        }
        FilePlan::Unbuilt => Step::Go(af::text(r, 503, true, "Jupyter no está compilado en este servidor (jupyter lite build, ver docs/JUPYTER.md).\n")),
        FilePlan::NotFound => Step::Go(af::text(r, 404, false, "No encontrado\n")),
        FilePlan::Php => Step::Php,
        FilePlan::File { file, preview, charge } => {
            let ext = af::ext_lower(&file);
            let hashes = if ext == "html" { inline_hashes(&af::read(&file)) } else { String::new() };
            app_headers(&mut r, mime(&ext), ["html", "json", "ipynb", "webmanifest"].contains(&ext.as_str()), &hashes);
            if charge {
                ctx.out = r;
                let refused = step!(charge_entry(ctx));
                r = std::mem::take(&mut ctx.out);
                if let Some(limit) = refused {
                    return Step::Go(budget_page(r, limit));
                }
            }
            if preview {
                r.header(
                    "Content-Security-Policy",
                    "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
                );
                r.header("Referrer-Policy", "no-referrer");
                r.header("Cache-Control", "no-store");
            }
            if af::file_basename(&file) == b"service-worker.js" {
                r.header("Service-Worker-Allowed", PREFIX);
            }
            Step::Go(af::send_file(r, &file, head))
        }
    }
}

#[cfg(test)]
#[path = "jupyter_tests.rs"]
mod tests;
