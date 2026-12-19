//! Public pages and files router.php serves itself, outside its API dispatch: the account QR and HFM preview pages, the
//! MCSI skill-creation page, the manual and the legal certificates (PDF), the local-version download link, the cron
//! refusals, the OpencriptG JSON viewer, security.txt and the App Links statement, the TwinDesk APK and pairing page,
//! the APK installer (page and downloads), the public documentation, Google's verification file, and the refusal of
//! anything but GET on /api/public/overview.
//!
//! Each path is reached at its own point of router.php, so the handler runs every router.php step before that point
//! itself, in order (`routes::self_prelude`): the isolated hosts, TRACE, the VPN and RaaS debt gates, then (for the
//! paths after them) the sibling-origin check of /api/ paths, the ML-DSA permit check and the web security bootstrap
//! with its OPTIONS answer. Large files are sent from disk as they are read (`core::file_body`).
//!
//! Left to PHP (decided before any step that counts or writes): GET /api/public/overview (its figures come from the
//! databases and the account service), a documentation page or Google file that is not on disk (PHP's 404 page), a
//! cron call with the right secret (the jobs run in PHP), a query string with array keys on a page that reads it, and
//! whatever a shared step cannot reproduce (`Step::Php` from core::gates / core::security).

use std::path::{Path, PathBuf};

use serde_json::json;

use super::{Fut, Route};
use crate::core::{auth, file_body, gates, peak, phpjson, platform_access as pa, router_steps, security, twindesk, Ctx, Reply, Step};
use crate::{step, State};

mod html;
#[cfg(test)]
mod tests;

/// Pages read no body; a larger one goes to PHP unread.
const MAX_BODY: usize = 65_536;

#[derive(Debug, Clone, PartialEq, Eq)]
enum Page {
    HfmPreview,
    SkillsEditor,
    Validar,
    Manual,
    Legal(&'static str),
    DownloadLocal,
    Cron,
    OpencriptgJson,
    SecurityTxt,
    Assetlinks,
    TwindeskApk,
    PublicOverview,
    /// `docs-site/<name>.html`
    Docs(String),
    /// The pairing code.
    TwindeskPair(String),
    Figcraft,
    Installer,
    InstallerDownload,
    Google,
}

/// Which page router.php serves for this `/l8`-stripped path, if any of these.
fn classify(sp: &str) -> Option<Page> {
    Some(match sp {
        "/hfm/preview" => Page::HfmPreview,
        "/skills-editor" => Page::SkillsEditor,
        "/validar" => Page::Validar,
        "/manual.pdf" => Page::Manual,
        "/legal/onapi.pdf" => Page::Legal("onapi"),
        "/legal/mercantil.pdf" => Page::Legal("mercantil"),
        "/legal/rnc.pdf" => Page::Legal("rnc"),
        "/download-local-version" | "/download-local-version.php" => Page::DownloadLocal,
        "/json/opencriptg" => Page::OpencriptgJson,
        "/.well-known/security.txt" | "/.well-known/security-policy.txt" => Page::SecurityTxt,
        "/.well-known/assetlinks.json" => Page::Assetlinks,
        "/twindesk/app.apk" => Page::TwindeskApk,
        "/api/public/overview" => Page::PublicOverview,
        "/figcraft" | "/figcraft/" => Page::Figcraft,
        "/instalador-apk" | "/instalador-apk/" => Page::Installer,
        "/instalador-apk/descargar" => Page::InstallerDownload,
        _ if sp.starts_with("/_cron/") => Page::Cron,
        _ => {
            if let Some(name) = docs_name(sp) {
                Page::Docs(name)
            } else if let Some(code) = pair_code(sp) {
                Page::TwindeskPair(code)
            } else if google_file(sp) {
                Page::Google
            } else {
                return None;
            }
        }
    })
}

/// `preg_match('~^/docs(?:/([a-z0-9-]{1,60}))?/?$~', $uri, $m)`: the page name (`index` without one).
fn docs_name(sp: &str) -> Option<String> {
    let rest = sp.strip_prefix("/docs")?;
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    if rest.is_empty() {
        return Some("index".into());
    }
    let name = rest.strip_prefix('/')?;
    (!name.is_empty() && name.len() <= 60 && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')).then(|| name.to_string())
}

/// `preg_match('~^/twindesk/pair/([A-Za-z0-9_-]{1,64})/?$~', $uri, $m)`: the code.
fn pair_code(sp: &str) -> Option<String> {
    let rest = sp.strip_prefix("/twindesk/pair/")?;
    let code = rest.strip_suffix('/').unwrap_or(rest);
    (!code.is_empty() && code.len() <= 64 && code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')).then(|| code.to_string())
}

/// `preg_match('#^/google[a-z0-9]+\.html$#i', $uri)`.
fn google_file(sp: &str) -> bool {
    let lower = sp.to_ascii_lowercase();
    let Some(mid) = lower.strip_prefix("/google").and_then(|r| r.strip_suffix(".html")) else { return false };
    !mid.is_empty() && mid.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

pub fn route_for(path: &str) -> Option<Route> {
    classify(&gates::sync_path(path)).map(|_| Route { handler: handle, max_body: MAX_BODY })
}

/// These paths run router.php's steps themselves (see the module comment).
pub fn self_prelude(path: &str) -> bool {
    classify(&gates::sync_path(path)).is_some()
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method.as_str() == "HEAD";
        match serve(state, ctx).await {
            // PHP's built-in server sends its default Content-type when the script set none, and no body to HEAD.
            Step::Go(r) => Step::Go(head_cut(head, router_steps::with_default_content_type(r))),
            Step::Halt(r) => Step::Halt(head_cut(head, router_steps::with_default_content_type(r))),
            Step::Php => Step::Php,
        }
    })
}

fn head_cut(head: bool, mut r: Reply) -> Reply {
    if head {
        r.body.clear();
        file_body::take(&mut r);
    }
    r
}

fn method(ctx: &Ctx) -> String {
    ctx.method.as_str().to_string()
}

fn get_or_head(ctx: &Ctx) -> bool {
    matches!(ctx.method.as_str(), "GET" | "HEAD")
}

/// A file of the PHP app (`__DIR__ . $rel`).
fn app_file(ctx: &Ctx, rel: &str) -> PathBuf {
    ctx.env.app_dir.join(rel.trim_start_matches('/'))
}

fn file_size(path: &Path) -> Option<u64> {
    std::fs::metadata(path).ok().filter(|m| m.is_file()).map(|m| m.len())
}

/// The reply so far with this status and body.
fn finish(ctx: &mut Ctx, status: u16, body: impl Into<Vec<u8>>) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.body = body.into();
    r
}

/// `http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "Not Found\n";`
fn plain(ctx: &mut Ctx, status: u16, no_store: bool, text: &str) -> Reply {
    ctx.out.header("Content-Type", "text/plain; charset=utf-8");
    if no_store {
        ctx.out.header("Cache-Control", "no-store");
    }
    finish(ctx, status, text)
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let sp = gates::sync_path(&ctx.path);
    let Some(page) = classify(&sp) else { return Step::Php };

    // What only PHP answers, decided before any step counts or writes anything.
    let reads_query = matches!(page, Page::SkillsEditor | Page::Legal(_) | Page::InstallerDownload);
    if reads_query && twindesk_query_has_array(ctx) {
        return Step::Php;
    }
    match &page {
        Page::PublicOverview if method(ctx) == "GET" => return Step::Php,
        Page::Docs(name) if file_size(&app_file(ctx, &format!("docs-site/{name}.html"))).is_none() => return Step::Php,
        Page::Google if google_path(ctx, &sp).is_none() => return Step::Php,
        _ => {}
    }

    // router.php, in order: the isolated hosts and TRACE, then the gates every request passes.
    step!(gates::project_hosts(ctx));
    if ctx.path.starts_with("//") {
        return Step::Php;
    }
    if let Some(reply) = gates::trace(ctx) {
        return Step::Halt(reply);
    }
    step!(gates::vpn_gate(ctx, &sp));
    step!(gates::raas_debt_gate(ctx, &sp));

    // Pages router.php serves right after those gates.
    match &page {
        Page::HfmPreview => return Step::Go(hfm_preview(ctx)),
        Page::SkillsEditor => return skills_editor(ctx).await,
        Page::Validar => return Step::Go(validar(ctx)),
        Page::Manual => return Step::Go(manual(ctx)),
        Page::Legal(id) => return Step::Go(legal(ctx, id)),
        _ => {}
    }
    if sp.starts_with("/api/") {
        step!(gates::sibling_origin(ctx));
    }
    if page == Page::DownloadLocal {
        return Step::Go(download_local(ctx));
    }

    // Steps after the web bootstrap that may need PHP: asked now, on a copy, before the bootstrap counts the request.
    match &page {
        Page::Cron if step!(cron_authorized(ctx, &sp)) => return Step::Php,
        Page::OpencriptgJson if get_or_head(ctx) && std::env::var("HASHCOD_JUPYTER_OPEN").as_deref() != Ok("1") => {
            let mut probe = pa::probe_copy(ctx);
            if let Step::Php = gates::platform_period_guard(state, &mut probe, false, true).await {
                return Step::Php;
            }
            step!(auth::auth_session(ctx));
        }
        Page::TwindeskPair(code) if twindesk::pair_valid(&ctx.env.app_dir, code, false).is_err() => return Step::Php,
        _ => {}
    }

    step!(gates::pqa_permit(ctx, &sp));
    step!(security::bootstrap(ctx, "web"));
    if ctx.method.as_str() == "OPTIONS" {
        return Step::Halt(finish(ctx, 204, Vec::new()));
    }

    match page {
        Page::Cron => Step::Go(cron_refusal(ctx, &sp)),
        Page::OpencriptgJson => opencriptg_json(state, ctx).await,
        Page::SecurityTxt => Step::Go(security_txt(ctx, &sp)),
        Page::Assetlinks => {
            ctx.out.header("Content-Type", "application/json; charset=utf-8");
            ctx.out.header("Cache-Control", "public, max-age=3600");
            ctx.out.header("X-Content-Type-Options", "nosniff");
            Step::Go(finish(ctx, 200, html::ASSETLINKS))
        }
        Page::TwindeskApk => Step::Go(twindesk_apk(ctx)),
        Page::PublicOverview => {
            // publicOverviewApi(): anything but GET (GET went to PHP above).
            ctx.out.header("Content-Type", "application/json; charset=utf-8");
            ctx.out.header("Cache-Control", "public, max-age=60");
            ctx.out.header("X-Content-Type-Options", "nosniff");
            Step::Go(finish(ctx, 405, r#"{"ok":false}"#))
        }
        Page::Docs(name) => Step::Go(docs(ctx, &name)),
        Page::TwindeskPair(code) => twindesk_pair(ctx, &code),
        Page::Figcraft => {
            ctx.out.header("Location", "/instalador-apk");
            Step::Go(finish(ctx, 302, Vec::new()))
        }
        Page::Installer => {
            // app-installer-page.php runs securityBootstrap('web') again.
            step!(security::bootstrap(ctx, "web"));
            html_headers(ctx);
            Step::Go(finish(ctx, 200, html::INSTALLER))
        }
        Page::InstallerDownload => Step::Go(installer_download(ctx)),
        Page::Google => Step::Go(google(ctx, &sp)),
        // Served before the bootstrap (above).
        Page::HfmPreview | Page::SkillsEditor | Page::Validar | Page::Manual | Page::Legal(_) | Page::DownloadLocal => Step::Php,
    }
}

fn twindesk_query_has_array(ctx: &Ctx) -> bool {
    super::twindesk::query_has_array(ctx)
}

/* ------------------------------------------------------------ before the bootstrap ------------------------------------------------------------ */

/// hfm-qr-page.php.
fn hfm_preview(ctx: &mut Ctx) -> Reply {
    let o = &mut ctx.out;
    o.header("Content-Type", "text/html; charset=utf-8");
    o.header("Cache-Control", "no-store");
    o.header("Referrer-Policy", "no-referrer");
    o.header("X-Content-Type-Options", "nosniff");
    o.header("X-Frame-Options", "DENY");
    o.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    o.header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://api.github.com; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
    finish(ctx, 200, html::HFM_PREVIEW)
}

/// `accountQrPageServe()` (account-qr-page.php).
fn validar(ctx: &mut Ctx) -> Reply {
    let o = &mut ctx.out;
    o.header("Content-Type", "text/html; charset=utf-8");
    o.header("Cache-Control", "no-store");
    o.header("X-Content-Type-Options", "nosniff");
    o.header("Referrer-Policy", "no-referrer");
    o.header("X-Frame-Options", "DENY");
    o.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    o.header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    finish(ctx, 200, html::VALIDAR)
}

/// `skillsEditorPageServe()` (skills-editor-page.php).
async fn skills_editor(ctx: &mut Ctx) -> Step<Reply> {
    let embed = ctx.get("embed").as_deref() == Some("jupyter");
    let connect = step!(security::csp_connect(ctx));
    let active = step!(gates::period_active(ctx));
    let o = &mut ctx.out;
    o.header("Content-Type", "text/html; charset=utf-8");
    o.header("Cache-Control", "no-store");
    o.header("X-Content-Type-Options", "nosniff");
    o.header("Referrer-Policy", "same-origin");
    o.header("X-Frame-Options", "SAMEORIGIN");
    o.header("Cross-Origin-Resource-Policy", "same-origin");
    o.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    o.header(
        "Content-Security-Policy",
        format!(
            "default-src 'self'; base-uri 'self'; frame-ancestors 'self'; object-src 'none'; form-action 'none'; \
             script-src 'self' 'wasm-unsafe-eval'; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; \
             img-src 'self' data: blob: https://avatars.githubusercontent.com; font-src 'self' data:; connect-src {connect}; \
             worker-src 'self' blob:; frame-src 'self' blob:"
        ),
    );
    if !active {
        return Step::Go(finish(ctx, 403, html::SKILLS_NO_PERIOD));
    }
    if std::env::var("HASHCOD_PEAK_OFF").as_deref() != Ok("1") {
        match peak::state(peak::now()) {
            peak::State::Active { mode: "slow", .. } => tokio::time::sleep(std::time::Duration::from_micros(peak::SLOW_US)).await,
            peak::State::Active { mode: "pause", end, .. } => {
                ctx.out.header("Retry-After", (end - peak::now()).max(1).to_string());
                let body = format!("{}{}{}", html::SKILLS_PAUSE_A, peak::clock(end), html::SKILLS_PAUSE_B);
                return Step::Go(finish(ctx, 403, body));
            }
            _ => {}
        }
    }
    let mut v = String::new();
    for asset in ["skills-editor.bundle.js", "skills-editor.bundle.css"] {
        let file = app_file(ctx, &format!("components/{asset}"));
        match std::fs::metadata(&file).ok().filter(|m| m.is_file()) {
            Some(m) => {
                let mtime = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
                v.push_str(&format!("{mtime:x}{:x}", m.len()));
            }
            None => v.push('x'),
        }
    }
    let v = &gates::sha256_hex(v.as_bytes())[..12];
    let body = format!(
        "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
         <meta name=\"robots\" content=\"noindex,nofollow\"><title>MCSI skill-creation · Hashcod Codespace</title>\
         <link rel=\"stylesheet\" href=\"/components/skills-editor.bundle.css?v={v}\"></head>\
         <body class=\"hsk-page{embed}\"><div id=\"hashcodSkillsEditorMount\"></div>\
         <script src=\"/components/skills-editor.bundle.js?v={v}\" defer></script></body></html>",
        embed = if embed { " hsk-embed" } else { "" },
    );
    Step::Go(finish(ctx, 200, body))
}

/// The platform manual (router.php).
fn manual(ctx: &mut Ctx) -> Reply {
    let path = app_file(ctx, "assets/manual/manual-hashcod-codespace.pdf");
    let size = file_size(&path);
    let Some(size) = size.filter(|_| get_or_head(ctx)) else { return plain(ctx, 404, false, "Not Found\n") };
    let o = &mut ctx.out;
    o.header("Content-Type", "application/pdf");
    o.header("Content-Disposition", "inline; filename=\"Manual-Hashcod-Codespace.pdf\"");
    o.header("Content-Length", size.to_string());
    o.header("Cache-Control", "public, max-age=3600");
    o.header("X-Content-Type-Options", "nosniff");
    let mut r = finish(ctx, 200, Vec::new());
    if method(ctx) == "GET" {
        file_body::stream(&mut r, &path);
    }
    r
}

/// `legalDocumentServe($id)` (legal-documents.php).
fn legal(ctx: &mut Ctx, id: &str) -> Reply {
    let (file, download) = match id {
        "onapi" => ("onapi-marca-hashcod.pdf", "ONAPI-HASHCOD-marca-mixta.pdf"),
        "mercantil" => ("registro-mercantil.pdf", "Registro-Mercantil-DIKTATCART.pdf"),
        _ => ("rnc.pdf", "RNC-DGII.pdf"),
    };
    let path = app_file(ctx, &format!("legal-evidence/{file}"));
    let Some(size) = file_size(&path).filter(|_| get_or_head(ctx)) else { return plain(ctx, 404, true, "Not Found\n") };
    let attachment = ctx.get("download").as_deref() == Some("1");
    let o = &mut ctx.out;
    o.header("Content-Type", "application/pdf");
    o.header("Content-Length", size.to_string());
    o.header("Content-Disposition", format!("{}; filename=\"{download}\"", if attachment { "attachment" } else { "inline" }));
    o.header("Cache-Control", "public, max-age=3600");
    o.header("X-Content-Type-Options", "nosniff");
    o.header("X-Frame-Options", "SAMEORIGIN");
    o.header("Content-Security-Policy", "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
    let mut r = finish(ctx, 200, Vec::new());
    if method(ctx) == "GET" {
        file_body::stream(&mut r, &path);
    }
    r
}

/// download-local-version.php: a redirect to the desktop installer.
fn download_local(ctx: &mut Ctx) -> Reply {
    for name in ["Content-Security-Policy", "Cross-Origin-Opener-Policy", "Cross-Origin-Resource-Policy", "X-Frame-Options", "ETag", "Last-Modified"] {
        ctx.out.remove_header(name);
    }
    let o = &mut ctx.out;
    o.header("Location", "https://github.com/w129/hashcod-codespace/releases/download/desktop-latest/Hashcod-Codespace-Setup.exe");
    o.header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    o.header("Pragma", "no-cache");
    o.header("Expires", "0");
    o.header("X-Content-Type-Options", "nosniff");
    o.header("Content-Disposition", "attachment; filename=\"Hashcod-Codespace-Setup.exe\"");
    finish(ctx, 302, Vec::new())
}

/* ------------------------------------------------------------ cron (backend-runtime.php) ------------------------------------------------------------ */

/// `hashcodCronSecret()`.
fn cron_secret(ctx: &Ctx) -> Step<String> {
    let mut v = step!(router_steps::secret_get(ctx, "HASHCOD_CRON_SECRET", ""));
    if v.is_empty() {
        v = std::env::var("HASHCOD_CRON_SECRET").unwrap_or_default();
    }
    Step::Go(router_steps::php_trim(&v).to_string())
}

/// `preg_match('/^[a-z0-9-]{1,40}$/', $task)`.
fn cron_task_ok(task: &str) -> bool {
    (1..=40).contains(&task.len()) && task.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// `preg_replace('/^Bearer\s+/i', '', $_SERVER['HTTP_AUTHORIZATION'] ?? '')`.
fn cron_given(ctx: &Ctx) -> String {
    let auth = router_steps::server_var(ctx, "HTTP_AUTHORIZATION").unwrap_or_default();
    if auth.get(..6).is_some_and(|p| p.eq_ignore_ascii_case("bearer")) {
        let rest = &auth[6..];
        let trimmed = rest.trim_start_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']);
        if trimmed.len() < rest.len() {
            return trimmed.to_string();
        }
    }
    auth
}

/// Whether `hashcodCronServe` gets past its two refusals (then the job runs: PHP's).
fn cron_authorized(ctx: &Ctx, sp: &str) -> Step<bool> {
    let secret = step!(cron_secret(ctx));
    let task = &sp["/_cron/".len()..];
    let given = cron_given(ctx);
    Step::Go(secret.len() >= 24 && cron_task_ok(task) && !given.is_empty() && secret.as_bytes() == given.as_bytes())
}

/// `hashcodCronServe($uri)`'s refusals: 404 (closed, or a malformed task name) and 401 (no or wrong secret).
fn cron_refusal(ctx: &mut Ctx, sp: &str) -> Reply {
    let closed = match cron_secret(ctx) {
        Step::Go(secret) => secret.len() < 24 || !cron_task_ok(&sp["/_cron/".len()..]),
        _ => true, // not reached: cron_authorized read the same secret before the bootstrap
    };
    let (payload, status) = if closed { (json!({"ok": false, "error": "Not found"}), 404) } else { (json!({"ok": false, "error": "Unauthorized"}), 401) };
    let body = phpjson::encode(&payload, phpjson::UNICODE_SLASHES);
    let o = &mut ctx.out;
    o.header("Content-Type", "application/json; charset=utf-8");
    o.header("Cache-Control", "no-store");
    o.header("Content-Length", body.len().to_string());
    o.header("Connection", "close");
    finish(ctx, status, body)
}

/* ------------------------------------------------------------ after the bootstrap ------------------------------------------------------------ */

/// opencriptg-json-view.php.
async fn opencriptg_json(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if !get_or_head(ctx) {
        ctx.out.header("Allow", "GET, HEAD");
        return Step::Go(finish(ctx, 405, Vec::new()));
    }
    if std::env::var("HASHCOD_JUPYTER_OPEN").as_deref() != Ok("1") {
        step!(gates::platform_period_guard(state, ctx, false, true).await);
        // accountAddonGuard('jupyter'): open to every signed-in account that is not an invited guest.
        if std::env::var("HASHCOD_ADDONS_OPEN").as_deref() != Ok("1") {
            let session = step!(auth::auth_session(ctx));
            if session.is_none_or(|s| s.guest_until > 0) {
                ctx.out.header("Content-Type", "application/json; charset=utf-8");
                ctx.out.header("Cache-Control", "no-store");
                let body = phpjson::encode(
                    &json!({"ok": false, "code": "addon_required", "addon": "jupyter", "error": "Jupyter MFA se contrata aparte y aún no está asignado a tu cuenta. Pídelo al asesor por WhatsApp."}),
                    phpjson::UNICODE,
                );
                return Step::Halt(finish(ctx, 403, body));
            }
        }
    }
    let nonce = security::csp_nonce(ctx);
    let o = &mut ctx.out;
    o.header("Content-Type", "text/html; charset=utf-8");
    o.header("Cache-Control", "no-store, private");
    o.header("Referrer-Policy", "no-referrer");
    o.header("X-Robots-Tag", "noindex, nofollow");
    o.header("Content-Security-Policy", format!("default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"));
    if method(ctx) == "HEAD" {
        return Step::Go(finish(ctx, 200, Vec::new()));
    }
    Step::Go(finish(ctx, 200, format!("{}{nonce}{}{nonce}{}", html::OCG_A, html::OCG_B, html::OCG_C)))
}

/// security.txt and security-policy.txt (RFC 9116).
fn security_txt(ctx: &mut Ctx, sp: &str) -> Reply {
    if !get_or_head(ctx) {
        ctx.out.header("Allow", "GET, HEAD");
        return plain(ctx, 405, false, "Method Not Allowed\n");
    }
    let path = app_file(ctx, sp);
    let Some(bytes) = path.is_file().then(|| std::fs::read(&path).ok()).flatten() else { return plain(ctx, 404, false, "Not Found\n") };
    let o = &mut ctx.out;
    o.header("Content-Type", "text/plain; charset=utf-8");
    o.header("Cache-Control", "public, max-age=86400");
    o.header("X-Content-Type-Options", "nosniff");
    let body = if method(ctx) == "HEAD" { Vec::new() } else { bytes };
    finish(ctx, 200, body)
}

/// twindesk-download.php.
fn twindesk_apk(ctx: &mut Ctx) -> Reply {
    let path = app_file(ctx, "twindesk-android/dist/twindesk-debug.apk");
    let Some(size) = file_size(&path) else {
        return plain(ctx, 503, true, "La app de TwinDesk para Android no está disponible en este servidor.\n");
    };
    apk(ctx, &path, size, "TwinDesk.apk")
}

/// The APK answer both download routes send (405 for anything but GET and HEAD).
fn apk(ctx: &mut Ctx, path: &Path, size: u64, filename: &str) -> Reply {
    if !get_or_head(ctx) {
        ctx.out.header("Allow", "GET, HEAD");
        return finish(ctx, 405, Vec::new());
    }
    let o = &mut ctx.out;
    o.header("Content-Type", "application/vnd.android.package-archive");
    o.header("Content-Disposition", format!("attachment; filename=\"{filename}\""));
    o.header("Content-Length", size.to_string());
    o.header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    o.header("X-Content-Type-Options", "nosniff");
    let mut r = finish(ctx, 200, Vec::new());
    if method(ctx) == "GET" {
        file_body::stream(&mut r, path);
    }
    r
}

/// app-installer-download.php (`APP_INSTALLER_APPS` of app-installer-lib.php).
fn installer_download(ctx: &mut Ctx) -> Reply {
    let id = ctx.get("app").unwrap_or_default();
    let found = [("pdfcraft", "PdfCraft.apk"), ("unlimited-ocr", "Unlimited-OCR.apk"), ("wordcraft", "WordCraft.apk"), ("gridcraft", "GridCraft.apk")]
        .into_iter()
        .find(|(app, _)| *app == id)
        .and_then(|(app, filename)| {
            let path = app_file(ctx, &format!("apk-downloads/{app}.apk"));
            file_size(&path).map(|size| (path, size, filename))
        });
    let Some((path, size, filename)) = found else { return plain(ctx, 404, true, "App no encontrada.\n") };
    apk(ctx, &path, size, filename)
}

/// The public documentation page (`docs-site/<name>.html`, known to exist).
fn docs(ctx: &mut Ctx, name: &str) -> Reply {
    let bytes = std::fs::read(app_file(ctx, &format!("docs-site/{name}.html"))).unwrap_or_default();
    let o = &mut ctx.out;
    o.header("Content-Type", "text/html; charset=utf-8");
    o.header("Cache-Control", "public, max-age=300");
    o.header("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    o.header("X-Content-Type-Options", "nosniff");
    o.header("Referrer-Policy", "strict-origin-when-cross-origin");
    let body = if method(ctx) == "HEAD" { Vec::new() } else { bytes };
    finish(ctx, 200, body)
}

/// The headers twindesk-pair-page.php and app-installer-page.php send.
fn html_headers(ctx: &mut Ctx) {
    let o = &mut ctx.out;
    o.header("Content-Type", "text/html; charset=utf-8");
    o.header("Cache-Control", "no-store, private");
    o.header("X-Content-Type-Options", "nosniff");
    o.header("Referrer-Policy", "strict-origin-when-cross-origin");
    o.header("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
}

/// twindesk-pair-page.php (it runs securityBootstrap('web') again, then reads the code).
fn twindesk_pair(ctx: &mut Ctx, code: &str) -> Step<Reply> {
    step!(security::bootstrap(ctx, "web"));
    let Ok(valid) = twindesk::pair_valid(&ctx.env.app_dir, code, true) else { return Step::Php };
    html_headers(ctx);
    let mut body = String::from(html::PAIR_HEAD);
    if valid {
        // htmlspecialchars() changes nothing in a code of [A-Za-z0-9_-].
        body.push_str(html::PAIR_VALID_A);
        body.push_str("https://hashcodcodespace.dev/twindesk/pair/");
        body.push_str(code);
        body.push_str(html::PAIR_VALID_B);
    } else {
        body.push_str(html::PAIR_EXPIRED);
    }
    body.push_str(html::PAIR_TAIL);
    Step::Go(finish(ctx, 200, body))
}

/// Google's verification file (`__DIR__ . '/' . basename($uri)`), when it is there.
fn google_path(ctx: &Ctx, sp: &str) -> Option<PathBuf> {
    let path = app_file(ctx, sp.rsplit('/').next().unwrap_or(""));
    path.is_file().then_some(path)
}

fn google(ctx: &mut Ctx, sp: &str) -> Reply {
    let bytes = google_path(ctx, sp).and_then(|p| std::fs::read(p).ok()).unwrap_or_default();
    let o = &mut ctx.out;
    o.header("Content-Type", "text/html; charset=utf-8");
    o.header("Cache-Control", "public, max-age=300");
    o.header("X-Robots-Tag", "noindex");
    finish(ctx, 200, bytes)
}

#[cfg(test)]
mod unit {
    use super::*;

    #[test]
    fn paths_router_php_serves() {
        assert_eq!(classify("/docs"), Some(Page::Docs("index".into())));
        assert_eq!(classify("/docs/"), Some(Page::Docs("index".into())));
        assert_eq!(classify("/docs/faq"), Some(Page::Docs("faq".into())));
        assert_eq!(classify("/docs/faq/"), Some(Page::Docs("faq".into())));
        assert_eq!(classify("/docs/Faq"), None);
        assert_eq!(classify("/docs//"), None);
        assert_eq!(classify("/docsx"), None);
        assert_eq!(classify(&format!("/docs/{}", "a".repeat(61))), None);
        assert_eq!(classify("/twindesk/pair/AbC_-9/"), Some(Page::TwindeskPair("AbC_-9".into())));
        assert_eq!(classify("/twindesk/pair/"), None);
        assert_eq!(classify("/twindesk/pair/a.b"), None);
        assert_eq!(classify("/googlea70d56fb90b51ee5.html"), Some(Page::Google));
        assert_eq!(classify("/GOOGLEabc.HTML"), Some(Page::Google));
        assert_eq!(classify("/google.html"), None);
        assert_eq!(classify("/google-x.html"), None);
        assert_eq!(classify("/_cron/x"), Some(Page::Cron));
        assert_eq!(classify("/_cron"), None);
        assert_eq!(classify("/legal/rnc.pdf"), Some(Page::Legal("rnc")));
        assert_eq!(classify("/legal/other.pdf"), None);
        assert!(route_for("/l8/docs").is_some() && route_for("/L8-CODESPACE/validar").is_some() && route_for("/l8x/docs").is_none());
        assert!(self_prelude("/manual.pdf") && !self_prelude("/api/tokens/status"));
        // Caddy serves these itself: never registered.
        assert!(route_for("/robots.txt").is_none() && route_for("/sitemap.xml").is_none());
    }

    #[test]
    fn cron_bearer() {
        let ctx = |auth: &str| {
            let mut headers = hyper::HeaderMap::new();
            headers.insert("authorization", auth.parse().unwrap());
            Ctx {
                method: hyper::Method::GET,
                path: "/_cron/x".into(),
                query: String::new(),
                cookies: Default::default(),
                headers,
                remote_addr: "127.0.0.1".parse().unwrap(),
                body: vec![],
                out: Reply::new(),
                env: std::sync::Arc::new(crate::core::env::Env { app_dir: "/nonexistent".into(), secrets_dir: "/nonexistent".into() }),
            }
        };
        assert_eq!(cron_given(&ctx("Bearer abc")), "abc");
        assert_eq!(cron_given(&ctx("bEaReR \t abc")), "abc");
        assert_eq!(cron_given(&ctx("Bearerabc")), "Bearerabc");
        assert_eq!(cron_given(&ctx("Token abc")), "Token abc");
        assert!(cron_task_ok("constancia-mirror") && !cron_task_ok("Bad") && !cron_task_ok("") && !cron_task_ok(&"a".repeat(41)));
    }
}
