//! The browser apps' files, moved from the *-app.php front controllers that router.php dispatches outside /api/:
//! `/apps/bash` (bash-app.php), `/apps/pdfcraft` (pdfcraft-app.php), `/apps/wordcraft` (wordcraft-app.php),
//! `/apps/ocr` (ocr-app.php), `/apps/builder` and `/builder-review` (builder-app.php), `/apps/pi` (pi-app.php),
//! `/apps/opencode` (opencode-app.php) and `/apps/drawdb` (drawdb-app.php), each with its `/…/*` files.
//!
//! These are pages: the pipeline's preludes hand them to PHP, so the handler runs router.php's steps before their
//! dispatch point itself (`page_prelude`, listed in `routes::self_prelude`): the project hosts, TRACE, the VPN gate, the
//! RaaS debt gate, the ML-DSA permit check, `securityBootstrap('web')` and its OPTIONS answer. (The generic period
//! guard, the Jupyter workspace guard and the sibling-origin check only cover /api/ paths.) Then each app's own code:
//! GET/HEAD only (405), `platformPeriodGuard(false)` (not for the review page), Hashcod Craft's add-on for WordCraft,
//! the bare prefix's 302, the "not built" 503, and the file with drawDB's headers (`core::app_files`), its gzipped
//! engine (`.wasm` from `.wasm.gz`) or PdfCraft's models and licences.
//!
//! Caddy serves the apps' `.js`/`.css`/`.wasm`/images itself (its `@static` matcher), so what reaches the gateway is
//! mostly the HTML pages, JSON and the files without those extensions; every branch is ported all the same.
//!
//! `Step::Php`, decided before anything runs: the source tarballs (`source.tar.gz`, built by `tar`/PharData on each
//! request), files larger than `app_files::MAX_FILE`, a period or add-on check PHP would answer from the account service
//! (asked first on a copy of the request), and whatever the shared steps leave to PHP.

use std::path::{Path, PathBuf};

use serde_json::json;

use crate::core::app_files::{self as af, Csp, DEFAULT_IMG};
use crate::core::router_steps::{pqa_require_permit_for_mutation, server_var, with_default_content_type};
use crate::core::{auth, gates, platform_access, security, Ctx, Reply, Step};
use crate::{step, State};

#[derive(Clone, Copy, PartialEq, Debug)]
enum App {
    Bash,
    Pdfcraft,
    Wordcraft,
    Ocr,
    Builder,
    BuilderReview,
    Pi,
    Opencode,
    Drawdb,
}

const APPS: [(App, &str); 9] = [
    (App::Bash, "/apps/bash"),
    (App::Pdfcraft, "/apps/pdfcraft"),
    (App::Wordcraft, "/apps/wordcraft"),
    (App::Ocr, "/apps/ocr"),
    (App::Builder, "/apps/builder"),
    (App::BuilderReview, "/builder-review"),
    (App::Pi, "/apps/pi"),
    (App::Opencode, "/apps/opencode"),
    (App::Drawdb, "/apps/drawdb"),
];

/// `$uri === $base || strpos($uri, "$base/") === 0`.
pub fn under(uri: &str, base: &str) -> bool {
    uri == base || (uri.starts_with(base) && uri.as_bytes().get(base.len()) == Some(&b'/'))
}

fn app_of(uri: &str) -> Option<(App, &'static str)> {
    APPS.iter().copied().find(|(_, base)| under(uri, base))
}

pub fn route_for(path: &str) -> Option<super::Route> {
    app_of(&gates::sync_path(path)).map(|_| super::Route { handler: handle, max_body: 65536 })
}

/// For `routes::self_prelude`.
pub fn self_prelude(path: &str) -> bool {
    app_of(&gates::sync_path(path)).is_some()
}

pub(super) fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(serve(state, ctx))
}

/// router.php's steps before it dispatches a page outside /api/ (see the module notes). `Go`: PHP would now run the
/// page's own code, with `ctx.out` holding the headers sent so far.
pub async fn page_prelude(_state: &State, ctx: &mut Ctx) -> Step<()> {
    step!(gates::project_hosts(ctx));
    if ctx.path.starts_with("//") {
        return Step::Php; // parse_url() would read "//x/y" as a host
    }
    if let Some(reply) = gates::trace(ctx) {
        return Step::Halt(reply);
    }
    let path = gates::sync_path(&ctx.path);
    step!(gates::vpn_gate(ctx, &path));
    step!(gates::raas_debt_gate(ctx, &path));
    step!(pqa_require_permit_for_mutation(ctx, &path));
    step!(security::bootstrap(ctx, "web"));
    if ctx.method.as_str() == "OPTIONS" {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 204;
        return Step::Halt(with_default_content_type(r));
    }
    Step::Go(())
}

/// `in_array($_SERVER['REQUEST_METHOD'], ['GET', 'HEAD'], true)`.
pub fn get_or_head(ctx: &Ctx) -> bool {
    matches!(ctx.method.as_str(), "GET" | "HEAD")
}

/// The 405 of the apps (`http_response_code(405); header('Allow: GET, HEAD')`).
pub fn not_allowed(ctx: &mut Ctx, allow: &str) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 405;
    r.header("Allow", allow);
    r
}

/// `accountAddonGuard($key)`: `None` when the visitor has the add-on, else its 403.
pub fn addon_guard(ctx: &mut Ctx, key: &'static str, label: &str) -> Step<Option<Reply>> {
    let visitor = step!(platform_access::Visitor::read(ctx));
    if step!(visitor.addons_active(ctx, auth::now())).contains(&key) {
        return Step::Go(None);
    }
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 403;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.body = crate::seal::php_json_unicode(&json!({"ok": false, "code": "addon_required", "addon": key,
        "error": format!("{label} se contrata aparte y aún no está asignado a tu cuenta. Pídelo al asesor por WhatsApp.")}));
    Step::Go(Some(r))
}

/// Whether `platformPeriodGuard(false)` (and `accountAddonGuard($key)`) would hand the request to PHP, asked on a copy
/// of the request before anything is counted (the security bootstrap writes rate counters).
pub async fn guards_need_php(state: &State, ctx: &Ctx, addon: Option<(&'static str, &str)>) -> bool {
    let mut probe = platform_access::probe_copy(ctx);
    match crate::core::router_steps::period_guard(state, &mut probe, false, true).await {
        Step::Php => return true,
        Step::Halt(_) => return false,
        Step::Go(()) => {}
    }
    match addon {
        Some((key, label)) => matches!(addon_guard(&mut probe, key, label), Step::Php),
        None => false,
    }
}

/// What an app's own code would answer once its guards pass, worked out from the files alone.
enum Plan {
    Redirect(String),
    Php,
    Unbuilt(&'static str),
    NotFound,
    /// `drawdbSendFile($file, $uri, ...)`.
    Send { file: PathBuf, uri: String, script: String },
    /// PdfCraft's models and licences: drawDB's headers (not HTML) with a day of cache.
    Plain { file: PathBuf, mime: &'static str },
    /// `.wasm` sent from its `.wasm.gz`, compressed or (for a client without gzip) inflated; `day`: PdfCraft's one-day cache.
    Wasm { gz: PathBuf, plain: Option<Vec<u8>>, day: bool },
}

/// `realpath(__DIR__ . '/' . $dir)` with an `index.html` in it.
fn built_root(app_dir: &Path, dir: &str) -> Option<PathBuf> {
    let root = af::realpath(&af::join(app_dir, dir.as_bytes()))?;
    root.join("index.html").is_file().then_some(root)
}

/// `$file = $rel === '' ? realpath($root . '/index.html') : realpath($root . '/' . $rel)`, kept when it is a file
/// inside the root.
fn resolve(root: &Path, rel: &str) -> Option<PathBuf> {
    let target = if rel.is_empty() { "index.html" } else { rel };
    af::realpath(&af::join(root, target.as_bytes())).filter(|f| f.is_file() && af::inside(f, root))
}

fn bash_connect() -> String {
    (47615..=47624).flat_map(|port| ["http", "ws"].map(move |s| format!("{s}://127.0.0.1:{port}"))).collect::<Vec<_>>().join(" ")
}

const OPENCODE_WEBLLM_CONNECT: &str = "https://huggingface.co https://*.huggingface.co https://*.hf.co https://raw.githubusercontent.com";
const BUILDER_IMG_SRC: &str = "'self' data: blob: https:";
const BUILDER_FRAME_SRC: &str = "https:";
const PDFCRAFT_CONNECT: &str = "blob: data:";

/// `builderRuntimeScriptSource($root)`.
fn builder_runtime(root: &Path) -> String {
    let Ok(raw) = std::fs::read(root.join("runtime.sha256")) else { return String::new() };
    let hash = gates::php_trim(std::str::from_utf8(&raw).unwrap_or("\u{1}"));
    let ok = hash.len() == 44 && hash.ends_with('=') && hash[..43].bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/');
    if ok { format!(" 'sha256-{hash}'") } else { String::new() }
}

/// The `.wasm` from its `.wasm.gz` (WordCraft, PdfCraft): `None` when there is no such file.
fn wasm_plan(ctx: &Ctx, root: &Path, rel: &str, day: bool) -> Option<Plan> {
    if !rel.ends_with(".wasm") {
        return None;
    }
    let gz = af::realpath(&af::join(root, format!("{rel}.gz").as_bytes())).filter(|g| g.is_file() && af::inside(g, root))?;
    let accept = server_var(ctx, "HTTP_ACCEPT_ENCODING").unwrap_or_default();
    if accept.to_ascii_lowercase().contains("gzip") {
        if af::filesize(&gz) > af::MAX_FILE {
            return Some(Plan::Php);
        }
        return Some(Plan::Wasm { gz, plain: None, day });
    }
    if af::filesize(&gz) > af::MAX_FILE {
        return Some(Plan::Php);
    }
    use std::io::Read;
    let raw = af::read(&gz);
    let mut out = Vec::new();
    let ok = flate2::read::GzDecoder::new(raw.as_slice()).take(af::MAX_FILE + 1).read_to_end(&mut out).is_ok();
    if out.len() as u64 > af::MAX_FILE {
        return Some(Plan::Php);
    }
    Some(Plan::Wasm { gz, plain: Some(if ok { out } else { Vec::new() }), day })
}

fn plan(ctx: &Ctx, app: App, base: &str, uri: &str) -> Plan {
    let prefix = format!("{base}/");
    if uri == base {
        return Plan::Redirect(if app == App::Drawdb { format!("{prefix}editor") } else { prefix });
    }
    let rel = &uri[prefix.len()..];
    let app_dir = ctx.env.app_dir.clone();
    if rel == "source.tar.gz" && matches!(app, App::Bash | App::Builder | App::Pi | App::Opencode | App::Drawdb) {
        return Plan::Php;
    }
    let (dir, unbuilt): (&str, &'static str) = match app {
        App::Bash => ("apps/bash", "La terminal Bash no está compilada en este servidor (bash-vm-build/build-image.sh).\n"),
        App::Pdfcraft => ("", "PdfCraft no está en este servidor (opencriptg-web/web/pdfcraft).\n"),
        App::Wordcraft => ("wordcraft-build/dist", "WordCraft no está compilado en este servidor (wordcraft-build/).\n"),
        App::Ocr => ("apps/ocr", "El escáner OCR no está compilado en este servidor (ocr-build/build.mjs).\n"),
        App::Builder => ("apps/builder", "El constructor visual no está compilado en este servidor (builder-build/build.mjs).\n"),
        App::BuilderReview => ("apps/builder-review", "La página de revisión no está compilada en este servidor (builder-build/build.mjs).\n"),
        App::Pi => ("apps/pi", "El espacio de agentes no está compilado en este servidor (pi-workspace-build/build.mjs).\n"),
        App::Opencode => ("apps/opencode", "OpenCode no está compilado en este servidor (opencode-build/build.mjs).\n"),
        App::Drawdb => ("apps/drawdb", "drawDB no está compilado en este servidor (third_party/drawdb/scripts/build.sh).\n"),
    };
    let root = if app == App::Pdfcraft {
        built_root(&app_dir, "apps/pdfcraft").or_else(|| built_root(&app_dir, "opencriptg-web/web/pdfcraft"))
    } else {
        built_root(&app_dir, dir)
    };
    let Some(root) = root else { return Plan::Unbuilt(unbuilt) };
    let send_uri = format!("{prefix}{}", if rel.is_empty() { "index.html" } else { rel });
    let send = |file: PathBuf, script: String| Plan::Send { file, uri: send_uri.clone(), script };
    match app {
        App::Drawdb => {
            let file = if rel.is_empty() { None } else { af::realpath(&af::join(&root, rel.as_bytes())).filter(|f| f.is_file() && af::inside(f, &root)) };
            match file {
                Some(file) => Plan::Send { file, uri: uri.to_string(), script: String::new() },
                None if !rel.is_empty() && !af::extension(rel.as_bytes()).is_empty() => Plan::NotFound,
                None => Plan::Send { file: root.join("index.html"), uri: format!("{prefix}index.html"), script: String::new() },
            }
        }
        App::Pdfcraft => {
            if let Some(p) = wasm_plan(ctx, &root, rel, true) {
                return p;
            }
            let Some(file) = resolve(&root, rel) else { return Plan::NotFound };
            let ext = af::ext_lower(&file);
            let name = af::file_basename(&file);
            if ["onnx", "md", "txt"].contains(&ext.as_str()) || [&b"LICENSE-APACHE"[..], b"LICENSE-MIT", b"NOTICE"].contains(&name) {
                Plan::Plain { file, mime: if ext == "onnx" { "application/octet-stream" } else { "text/plain; charset=utf-8" } }
            } else {
                send(file, String::new())
            }
        }
        App::Wordcraft => {
            if let Some(p) = wasm_plan(ctx, &root, rel, false) {
                return p;
            }
            resolve(&root, rel).map_or(Plan::NotFound, |f| send(f, String::new()))
        }
        App::Builder => {
            let script = builder_runtime(&root);
            resolve(&root, rel).map_or(Plan::NotFound, |f| send(f, script))
        }
        App::BuilderReview => resolve(&root, rel).filter(|f| af::file_basename(f) != b"runtime.sha256").map_or(Plan::NotFound, |f| send(f, String::new())),
        _ => resolve(&root, rel).map_or(Plan::NotFound, |f| send(f, String::new())),
    }
}

fn too_big(plan: &Plan, head: bool) -> bool {
    match plan {
        Plan::Send { file, .. } | Plan::Plain { file, .. } => !head && af::filesize(file) > af::MAX_FILE,
        Plan::Php => true,
        _ => false,
    }
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let uri = gates::sync_path(&ctx.path);
    let Some((app, base)) = app_of(&uri) else { return Step::Php };
    let head = ctx.method.as_str() == "HEAD";
    let plan = if get_or_head(ctx) {
        let p = plan(ctx, app, base, &uri);
        if too_big(&p, head) {
            return Step::Php;
        }
        Some(p)
    } else {
        None
    };
    if plan.is_some() && app != App::BuilderReview && guards_need_php(state, ctx, (app == App::Wordcraft).then_some(("craft", "Hashcod Craft"))).await {
        return Step::Php;
    }
    step!(page_prelude(state, ctx).await);
    let Some(plan) = plan else { return Step::Go(with_default_content_type(not_allowed(ctx, "GET, HEAD"))) };
    if app != App::BuilderReview {
        step!(crate::core::router_steps::period_guard(state, ctx, false, true).await);
    }
    if app == App::Wordcraft {
        if let Some(refusal) = step!(addon_guard(ctx, "craft", "Hashcod Craft")) {
            return Step::Go(refusal);
        }
    }
    if app == App::BuilderReview && !matches!(plan, Plan::Redirect(_)) {
        ctx.out.header("X-Robots-Tag", "noindex, nofollow");
    }
    let r = std::mem::take(&mut ctx.out);
    let csp_for = |script: &str| -> (String, &'static str, &'static str, String) {
        match app {
            App::Bash => (String::new(), DEFAULT_IMG, "", bash_connect()),
            App::Opencode => (String::new(), DEFAULT_IMG, "", OPENCODE_WEBLLM_CONNECT.to_string()),
            App::Pdfcraft => (String::new(), DEFAULT_IMG, "", PDFCRAFT_CONNECT.to_string()),
            App::Builder => (script.to_string(), BUILDER_IMG_SRC, BUILDER_FRAME_SRC, String::new()),
            App::BuilderReview => (String::new(), BUILDER_IMG_SRC, "", String::new()),
            _ => (String::new(), DEFAULT_IMG, "", String::new()),
        }
    };
    let reply = match plan {
        Plan::Redirect(to) => {
            let mut r = r;
            r.status = 302;
            r.header("Location", to);
            r
        }
        Plan::Php => return Step::Php,
        Plan::Unbuilt(msg) => af::text(r, 503, true, msg),
        Plan::NotFound => af::text(r, 404, false, "No encontrado\n"),
        Plan::Send { file, uri, script } => {
            let (script, img, frame, connect) = csp_for(&script);
            af::drawdb_send_file(r, &file, &uri, Csp { img_src: img, script_extra: &script, frame_src: frame, connect_extra: &connect }, head)
        }
        Plan::Plain { file, mime } => {
            let mut r = r;
            af::drawdb_headers(&mut r, mime, false, Csp { connect_extra: PDFCRAFT_CONNECT, ..Csp::default() });
            r.header("Cache-Control", "private, max-age=86400");
            af::send_file(r, &file, head)
        }
        Plan::Wasm { gz, plain, day } => {
            let mut r = r;
            let csp = if day { Csp { connect_extra: PDFCRAFT_CONNECT, ..Csp::default() } } else { Csp::default() };
            af::drawdb_headers(&mut r, "application/wasm", false, csp);
            if day {
                r.header("Cache-Control", "private, max-age=86400");
            }
            if plain.is_none() {
                r.header("Content-Encoding", "gzip");
            }
            r.header("Vary", "Accept-Encoding");
            r.status = 200;
            match plain {
                Some(body) => {
                    r.header("Content-Length", body.len().to_string());
                    if !head {
                        r.body = body;
                    }
                    r
                }
                None => af::send_file(r, &gz, head),
            }
        }
    };
    Step::Go(with_default_content_type(reply))
}

#[cfg(test)]
#[path = "browser_apps_tests.rs"]
pub(super) mod tests;
