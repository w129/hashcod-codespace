//! The pages router.php serves near the end of its dispatch, and the landing railway-router.php serves first:
//!
//! - `/`, `/index.php`, `/index.html` (and the same under `/l8`, `/l8-codespace`) and `/404.html`: the access screen,
//!   `l8_require_html_page('index.php')` → `mldsaGateHtml($base, true)` (core::entry_page). On Railway
//!   (`RAILWAY_ENVIRONMENT_ID`), railway-router.php answers the three landing paths itself with only
//!   `securityApplyHeaders()`, before router.php; elsewhere (and `/404.html` always) router.php reaches it after every
//!   gate and `securityBootstrap('web')`, with `REQUEST_URI` rewritten to `/` for the two old bookmarks.
//! - The privacy aliases (`/privacy/`, `/privacy.php`, `/politica`, `/politica/`, `/politica-de-privacidad`,
//!   `/politica-de-privacidad/`): the 308 to `/privacy` after `securityBootstrap('web')` (run with `REQUEST_URI` set to
//!   `/privacy`).
//! - The routed pages `/admin-device-setup` (`.php`) and `/gateway` (`.php`, behind `platformPeriodGuard(true)`):
//!   `l8_require_html_page($page)`, read from the PHP file itself (its markup, with the PHP blocks it is known to have).
//! - `/<slug>`: a Hatch Command shared tablet (hatch-share-page.php), router.php's last route.
//!
//! Left to PHP, decided before anything is counted or written: a public base other than `/` (`L8_PUBLIC_BASE`, a
//! `github.io` host), a first page whose source files changed since the template was generated, a release file with a
//! date `strtotime` reads in another form, a signed-in visitor while a service key is configured (the policy, Pro and
//! add-on lookups use PHP's cache and the account service), period values that are not integers, a routed page whose
//! file is missing or has PHP blocks other than the known ones, `/privacy` itself (its documents are PHP arrays), a slug
//! that any earlier route of router.php may answer (every literal path of router.php and railway-router.php is excluded,
//! as a prefix), a slug naming a file or directory of the app, a slug without a readable share (PHP's 404 page echoes the
//! raw request target, which this side does not see), shares in the shared Redis state, and share values that are not
//! strings.

use std::path::Path;
use std::sync::OnceLock;

use serde_json::Value;

use super::{Fut, Route};
use crate::core::constancia_lib::h;
use crate::core::entry_page::{self as ep, BODY_PREFIX};
use crate::core::platform_access::{self as pa, Visitor};
use crate::core::router_steps::with_default_content_type;
use crate::core::{auth, gates, hatch_share as hs, security, Ctx, Reply, Step};
use crate::{step, State};

#[cfg(test)]
mod tests;

/// Pages read no body; a larger one goes to PHP unread.
const MAX_BODY: usize = 65_536;

const PRIVACY_ALIASES: &[&str] = &["/privacy/", "/privacy.php", "/politica", "/politica/", "/politica-de-privacidad", "/politica-de-privacidad/"];

#[derive(Debug, Clone, PartialEq, Eq)]
enum Page {
    /// The access screen; `true` for `/index.php` and `/index.html` (whose `REQUEST_URI` router.php rewrites to `/`).
    Root(bool),
    /// `/404.html`, which renders the access screen too (never through railway-router.php).
    NotFoundHtml,
    PrivacyAlias,
    AdminDeviceSetup,
    Gateway,
    Share(String),
}

/// `preg_match('~^/([a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?)/?$~', $uri, $m)`: the slug.
fn slug_of(sp: &str) -> Option<String> {
    let rest = sp.strip_prefix('/')?;
    let slug = rest.strip_suffix('/').unwrap_or(rest);
    hs::slug_valid(slug).then(|| slug.to_string())
}

fn classify(sp: &str) -> Option<Page> {
    Some(match sp {
        "" | "/" => Page::Root(false),
        "/index.php" | "/index.html" => Page::Root(true),
        "/404.html" => Page::NotFoundHtml,
        "/admin-device-setup" | "/admin-device-setup.php" => Page::AdminDeviceSetup,
        "/gateway" | "/gateway.php" => Page::Gateway,
        _ if PRIVACY_ALIASES.contains(&sp) => Page::PrivacyAlias,
        // api.php's own (router.php sends them there): api_leftovers.rs.
        "/json" | "/cmd" => return None,
        _ => Page::Share(slug_of(sp)?),
    })
}

pub fn route_for(path: &str) -> Option<Route> {
    if path.starts_with("//") {
        return None;
    }
    classify(&gates::sync_path(path)).map(|_| Route { handler: handle, max_body: MAX_BODY })
}

/// These paths run router.php's (or railway-router.php's) steps themselves, when no route registered before this one
/// answers them (`routes::route_for` tries this module last).
pub fn self_prelude(path: &str) -> bool {
    let handler = |r: Route| r.handler as usize;
    route_for(path).map(handler).is_some_and(|mine| super::route_for(path).map(handler) == Some(mine))
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method.as_str() == "HEAD";
        let cut = |r: Reply| if head { Reply { body: Vec::new(), ..r } } else { r };
        match serve(state, ctx).await {
            Step::Go(r) => Step::Go(cut(r)),
            Step::Halt(r) => Step::Halt(cut(r)),
            Step::Php => Step::Php,
        }
    })
}

/// railway-router.php's choice: on Railway the landing paths never reach router.php.
fn railway(ctx: &Ctx) -> bool {
    #[cfg(test)]
    if let Some(v) = tests::railway_override() {
        let _ = ctx;
        return v;
    }
    let _ = ctx;
    crate::core::env::on_railway()
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let sp = gates::sync_path(&ctx.path);
    let Some(page) = classify(&sp) else { return Step::Php };
    match page {
        Page::Root(alias) => {
            // Decided before any step: everything the page needs that only PHP may have.
            let page = step!(prepare_gate(ctx));
            if railway(ctx) {
                // railway-router.php: the isolated hosts, then the landing with only the security headers.
                step!(gates::project_hosts(ctx));
                step!(security::apply_headers(ctx));
                return Step::Go(gate_reply(ctx, page));
            }
            step!(router_steps_until_bootstrap(state, ctx, &sp, if alias { Some("/") } else { None }).await);
            Step::Go(gate_reply(ctx, page))
        }
        Page::NotFoundHtml => {
            let page = step!(prepare_gate(ctx));
            step!(router_steps_until_bootstrap(state, ctx, &sp, None).await);
            Step::Go(gate_reply(ctx, page))
        }
        Page::PrivacyAlias => privacy_alias(state, ctx, &sp).await,
        Page::AdminDeviceSetup | Page::Gateway => routed_page(state, ctx, &sp, page == Page::Gateway).await,
        Page::Share(slug) => share(state, ctx, &sp, &slug).await,
    }
}

/// router.php from its start to its blanket `OPTIONS` answer, for a path served after `securityBootstrap('web')`: the
/// isolated hosts, TRACE, the VPN and RaaS debt gates, the permit check and the bootstrap (run with `REQUEST_URI`
/// rewritten to `rewrite` when router.php rewrites it). `Halt` for every answer on the way.
async fn router_steps_until_bootstrap(state: &State, ctx: &mut Ctx, sp: &str, rewrite: Option<&str>) -> Step<()> {
    let _ = state;
    step!(gates::project_hosts(ctx));
    if ctx.path.starts_with("//") {
        return Step::Php;
    }
    if let Some(reply) = gates::trace(ctx) {
        return Step::Halt(reply);
    }
    step!(gates::vpn_gate(ctx, sp));
    step!(gates::raas_debt_gate(ctx, sp));
    step!(gates::pqa_permit(ctx, sp));
    match rewrite {
        Some(uri) => {
            let raw = std::mem::replace(&mut ctx.path, uri.to_string());
            let result = security::bootstrap(ctx, "web");
            ctx.path = raw;
            step!(result);
        }
        None => step!(security::bootstrap(ctx, "web")),
    }
    if ctx.method.as_str() == "OPTIONS" && !is_privacy_alias(sp) {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 204;
        return Step::Halt(with_default_content_type(r));
    }
    Step::Go(())
}

fn is_privacy_alias(sp: &str) -> bool {
    PRIVACY_ALIASES.contains(&sp)
}

/* ------------------------------------------------------------ the access screen ------------------------------------------------------------ */

/// The page markup without the nonce, computed before any step (see the module notes).
struct GatePage {
    html: String,
}

/// An integer of the period cookie as `(int)` prints it, where that is certain.
fn int_attr(v: Option<&Value>) -> Step<i64> {
    match v {
        None | Some(Value::Null) => Step::Go(0),
        Some(Value::Number(n)) if n.is_i64() => Step::Go(n.as_i64().unwrap_or(0)),
        _ => Step::Php,
    }
}

fn prepare_gate(ctx: &Ctx) -> Step<GatePage> {
    let host = pa::server_var(ctx, "HTTP_HOST").unwrap_or_default();
    if ep::public_base(&ctx.env, &host) != "/" {
        return Step::Php;
    }
    let app = ctx.env.app_dir.clone();
    if !ep::sources_ok(&app) {
        return Step::Php;
    }
    let visitor = step!(Visitor::read(ctx));
    // policyConsentSyncAccount(): with a session and a service key it reads PHP's cache and the account service.
    if visitor.session.is_some() && visitor.has_admin_key {
        return Step::Php;
    }
    let version = step!(pa::policy_version(ctx));
    let now = auth::now();
    let accepted = pa::consent_data(ctx, &visitor.secret, &visitor.host, &version).is_some();
    let mut attrs = String::from(BODY_PREFIX);
    if accepted {
        attrs.push_str(" data-hashcod-policy-consent=\"1\"");
    }
    attrs.push_str(&format!(" data-hashcod-policy-version=\"{}\"", h(&version)));
    let period = visitor.period.clone();
    let expired = period.as_ref().is_some_and(|d| {
        pa::get(d, "state").and_then(Value::as_str) == Some("expired")
            || (!pa::php_empty(pa::get(d, "expiresAt")) && gates::php_intval(pa::get(d, "expiresAt").unwrap_or(&Value::Null)) <= now)
    });
    if let Some(d) = &period {
        if !pa::php_empty(pa::get(d, "expiresAt")) && !matches!(pa::get(d, "expiresAt"), Some(Value::Number(n)) if n.is_i64()) {
            return Step::Php; // (int) of a float or a numeric string: left to PHP
        }
    }
    if expired {
        attrs.push_str(" data-hashcod-period-expired=\"1\"");
    } else if visitor.period_active(ctx, now) {
        let days = step!(int_attr(period.as_ref().and_then(|d| pa::get(d, "days"))));
        let expires = step!(int_attr(period.as_ref().and_then(|d| pa::get(d, "expiresAt"))));
        let pro = step!(visitor.pro_ends(ctx, now)).unwrap_or(0);
        let trial = period.as_ref().and_then(|d| pa::get(d, "trialEndsAt")).and_then(|v| if v.is_i64() { v.as_i64() } else { None }).is_some_and(|t| t > now);
        let addons = step!(visitor.addons_active(ctx, now));
        attrs.push_str(&format!(
            " data-hashcod-period-days=\"{days}\" data-hashcod-period-expires-at=\"{expires}\" data-hashcod-period-now=\"{now}\" data-hashcod-pro-expires-at=\"{pro}\" data-hashcod-trial-active=\"{}\"",
            if trial { "1" } else { "0" }
        ));
        attrs.push_str(&format!(" data-hashcod-addons=\"{}\"", h(&addons.join(","))));
    } else {
        attrs.push_str(" data-hashcod-period-required=\"1\"");
    }
    match ep::gate_html(&app, &attrs, accepted) {
        Ok(html) => Step::Go(GatePage { html }),
        Err(()) => Step::Php,
    }
}

/// `l8_html_headers(true, 0)` and the page with this request's nonce. `l8_init_compression()` never compresses under
/// PHP's built-in server, which already holds an output buffer (`ob_get_level() > 0`): Caddy compresses the page.
fn gate_reply(ctx: &mut Ctx, page: GatePage) -> Reply {
    let nonce = security::csp_nonce(ctx);
    let body = ep::apply_csp_nonce(page.html.as_bytes(), &nonce);
    html_reply(ctx, body)
}

fn html_reply(ctx: &mut Ctx, body: Vec<u8>) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 200;
    r.header("Content-Type", "text/html; charset=utf-8");
    r.header("Cache-Control", "no-store, no-cache, must-revalidate");
    r.header("X-L8-Serve", "php-html");
    r.body = body;
    r
}

/* ------------------------------------------------------------ privacy aliases ------------------------------------------------------------ */

async fn privacy_alias(state: &State, ctx: &mut Ctx, sp: &str) -> Step<Reply> {
    // parse_url($uri, PHP_URL_QUERY): a fragment or other characters parse_url may split differently stay in PHP.
    if ctx.query.contains('#') {
        return Step::Php;
    }
    step!(router_steps_until_bootstrap(state, ctx, sp, Some("/privacy")).await);
    let raw = ctx.path.clone();
    let prefix = &raw[..raw.len() - sp.len()];
    let suffix = if ctx.query.is_empty() { String::new() } else { format!("?{}", ctx.query) };
    let mut r = std::mem::take(&mut ctx.out);
    r.header("Cache-Control", "no-store");
    r.header("Location", format!("{prefix}/privacy{suffix}"));
    r.status = 308;
    Step::Halt(with_default_content_type(r))
}

/* ------------------------------------------------------------ routed pages ------------------------------------------------------------ */

/// What a known PHP block of a routed page does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Block {
    AdminSetupHead,
    GatewayHead,
    EchoBaseHtml,
    EchoBaseJson,
}

const ADMIN_SETUP_HEAD: &str = "header('Cache-Control: no-store');\nheader('X-Robots-Tag: noindex, nofollow');\nheader('Referrer-Policy: no-referrer');\nheader(\"Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'\");";
const GATEWAY_HEAD: &str = "require_once __DIR__ . '/security.php';\nrequire_once __DIR__ . '/l8-html.php';\nsecurityBootstrap('web');\n$L8_BASE = l8_public_base_path();\n// gateway.php - Canjear código único y descargar carpeta (l8 codespace)";

#[derive(Debug, Clone, PartialEq, Eq)]
enum Part {
    Text(String),
    Code(Block),
}

/// A PHP file made of text and the known blocks (`<?php … ?>`, `<?= … ?>`), with the newline right after `?>` eaten
/// as PHP does. `None` for anything else.
fn parse_php_template(src: &str) -> Option<Vec<Part>> {
    let mut parts = Vec::new();
    let mut rest = src;
    loop {
        let Some(open) = rest.find("<?") else {
            if !rest.is_empty() {
                parts.push(Part::Text(rest.to_string()));
            }
            return Some(parts);
        };
        if open > 0 {
            parts.push(Part::Text(rest[..open].to_string()));
        }
        let after = &rest[open..];
        let (code_start, echo) = if let Some(r) = after.strip_prefix("<?php") {
            (r, false)
        } else if let Some(r) = after.strip_prefix("<?=") {
            (r, true)
        } else {
            return None;
        };
        let close = code_start.find("?>")?;
        let code = code_start[..close].trim();
        let block = match (echo, code) {
            (false, c) if c == ADMIN_SETUP_HEAD => Block::AdminSetupHead,
            (false, c) if c == GATEWAY_HEAD => Block::GatewayHead,
            (false, "echo htmlspecialchars($L8_BASE, ENT_QUOTES, 'UTF-8');") => Block::EchoBaseHtml,
            (false, "echo json_encode($L8_BASE, JSON_UNESCAPED_SLASHES);") => Block::EchoBaseJson,
            _ => return None,
        };
        parts.push(Part::Code(block));
        rest = &code_start[close + 2..];
        if let Some(r) = rest.strip_prefix("\r\n") {
            rest = r;
        } else if let Some(r) = rest.strip_prefix('\n') {
            rest = r;
        }
    }
}

async fn routed_page(state: &State, ctx: &mut Ctx, sp: &str, gateway: bool) -> Step<Reply> {
    let file = if gateway { "gateway.php" } else { "admin-device-setup.php" };
    let app = ctx.env.app_dir.clone();
    let Ok(src) = std::fs::read_to_string(app.join(file)) else { return Step::Php };
    let Some(parts) = parse_php_template(&src) else { return Step::Php };
    let expected_head = if gateway { Block::GatewayHead } else { Block::AdminSetupHead };
    if parts.iter().filter(|p| matches!(p, Part::Code(b) if *b == Block::AdminSetupHead || *b == Block::GatewayHead)).count() != 1
        || !matches!(parts.first(), Some(Part::Code(b)) if *b == expected_head)
    {
        return Step::Php;
    }
    let host = pa::server_var(ctx, "HTTP_HOST").unwrap_or_default();
    if ep::public_base(&ctx.env, &host) != "/" {
        return Step::Php;
    }
    if gateway {
        // platformPeriodGuard(true) runs after the bootstrap: asked now, on a copy, whether it needs PHP.
        let mut probe = pa::probe_copy(ctx);
        if let Step::Php = gates::platform_period_guard(state, &mut probe, true, true).await {
            return Step::Php;
        }
    }
    step!(router_steps_until_bootstrap(state, ctx, sp, None).await);
    if gateway {
        step!(gates::platform_period_guard(state, ctx, true, true).await);
    }
    // l8_require_html_page($page): compression, l8_html_headers(true, 0), then the page's own output.
    let nonce = security::csp_nonce(ctx);
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 200;
    r.header("Content-Type", "text/html; charset=utf-8");
    r.header("Cache-Control", "no-store, no-cache, must-revalidate");
    r.header("X-L8-Serve", "php-html");
    ctx.out = r;
    let mut html = String::new();
    for part in &parts {
        match part {
            Part::Text(t) => html.push_str(t),
            Part::Code(Block::AdminSetupHead) => {
                let o = &mut ctx.out;
                o.header("Cache-Control", "no-store");
                o.header("X-Robots-Tag", "noindex, nofollow");
                o.header("Referrer-Policy", "no-referrer");
                o.header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
            }
            Part::Code(Block::GatewayHead) => match security::bootstrap(ctx, "web") {
                Step::Go(()) => {}
                Step::Halt(r) => return Step::Halt(r),
                Step::Php => return Step::Php,
            },
            Part::Code(Block::EchoBaseHtml) => html.push('/'),
            Part::Code(Block::EchoBaseJson) => html.push_str("\"/\""),
        }
    }
    let html = with_runtime_tags(&app, html);
    let body = ep::apply_csp_nonce(html.as_bytes(), &nonce);
    let mut r = std::mem::take(&mut ctx.out);
    r.body = body;
    Step::Go(r)
}

/// `str_ireplace('</script', '<\/script', $s)`.
fn escape_script_close(s: &str) -> String {
    let lower = s.to_ascii_lowercase();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while let Some(pos) = lower[i..].find("</script") {
        out.push_str(&s[i..i + pos]);
        out.push_str("<\\/script");
        i += pos + "</script".len();
    }
    out.push_str(&s[i..]);
    out
}

/// `strripos($s, $needle)`.
fn strripos(s: &str, needle: &str) -> Option<usize> {
    s.to_ascii_lowercase().rfind(needle)
}

/// The PQC action runtime and the interface sounds l8_require_html_page adds to every routed page (base `/`).
fn with_runtime_tags(app: &Path, mut html: String) -> String {
    let js = std::fs::read(app.join("components/pqc-action-runtime.js")).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    let tag = if js.is_empty() {
        "<script src=\"/components/pqc-action-runtime.js?v=20260928-pqcactions1\" data-hashcod-pqc-action-runtime=\"true\"></script>".to_string()
    } else {
        format!("<script id=\"hashcod-pqc-action-preboot\">{}</script>", escape_script_close(&js))
    };
    match strripos(&html, "</head>") {
        Some(p) => html.insert_str(p, &tag),
        None => html.insert_str(0, &tag),
    }
    if !html.contains("data-hashcod-ui-sounds=") {
        let sound = "<script defer src=\"/components/ui-interaction-sounds.js?v=20261006-ui-sounds1\" data-hashcod-ui-sounds=\"true\"></script>";
        match strripos(&html, "</body>") {
            Some(p) => html.insert_str(p, sound),
            None => html.push_str(sound),
        }
    }
    html
}

/* ------------------------------------------------------------ shared tablets ------------------------------------------------------------ */

/// Every path router.php (or railway-router.php) names literally: `'/x'`, `"/x"`, `^/x` (with a trailing `/` when it
/// has one), lower case. A slug that one of them starts, or that equals one of them without the slash, is left to PHP.
fn literal_paths(src: &[u8]) -> Vec<String> {
    let mut out = Vec::new();
    for i in 0..src.len().saturating_sub(1) {
        if !matches!(src[i], b'\'' | b'"' | b'^') || src[i + 1] != b'/' {
            continue;
        }
        let mut j = i + 2;
        while j < src.len() && (src[j].is_ascii_alphanumeric() || matches!(src[j], b'.' | b'_' | b'-')) {
            j += 1;
        }
        if j == i + 2 {
            continue;
        }
        if j < src.len() && src[j] == b'/' {
            j += 1;
        }
        out.push(String::from_utf8_lossy(&src[i + 1..j]).to_ascii_lowercase());
    }
    out.sort();
    out.dedup();
    out
}

fn router_literals(app: &Path) -> Option<Vec<String>> {
    let mut all = Vec::new();
    for file in ["router.php", "railway-router.php"] {
        all.extend(literal_paths(&std::fs::read(app.join(file)).ok()?));
    }
    Some(all)
}

fn claimed_by_router(app: &Path, sp: &str) -> bool {
    let Some(literals) = router_literals(app) else { return true };
    let p = sp.to_ascii_lowercase();
    literals.iter().any(|t| p.starts_with(t.as_str()) || t.trim_end_matches('/') == p.trim_end_matches('/'))
}

/// A share value read as `(string)($share[$k] ?? $default)`: `Err` for values whose string form needs PHP.
fn share_str<'a>(share: &'a Value, key: &str) -> Result<Option<&'a str>, ()> {
    match pa::get(share, key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        _ => Err(()),
    }
}

async fn share(state: &State, ctx: &mut Ctx, sp: &str, slug: &str) -> Step<Reply> {
    let app = ctx.env.app_dir.clone();
    if claimed_by_router(&app, sp) || std::fs::symlink_metadata(app.join(slug)).is_ok() || security::shared_state_configured() || !hatch_page_sources_ok(&app) {
        return Step::Php;
    }
    // hatchShareGet($slug): read now (shares are created once and never rewritten); a missing or unreadable one ends in
    // PHP's 404 page.
    let Ok(raw) = std::fs::read(app.join("data_storage/hatch-share").join(format!("{slug}.json"))) else { return Step::Php };
    let share = match crate::core::phpjson::decode(&raw) {
        Ok(Some(v)) if v.is_object() || v.is_array() => v,
        _ => return Step::Php,
    };
    let Ok(html) = share_page_html(&app, &share) else { return Step::Php };
    // Denied paths and probes answer before it (securityNotFoundQuiet).
    step!(router_steps_until_bootstrap(state, ctx, sp, None).await);
    let uri = sp;
    if security::is_denied_path(uri) || security::is_probe_path(uri) {
        return Step::Halt(step!(security::not_found_quiet(ctx)));
    }
    hs::dir(ctx); // hatchShareDir(): creates data_storage/hatch-share (0700) as PHP's read does
    let mut r = std::mem::take(&mut ctx.out);
    r.header("Content-Type", "text/html; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    r.body = html.into_bytes();
    Step::Go(r)
}

/// SHA-256 of the PHP files whose logic `share_page_html` reproduces; when any differs on disk the page is PHP's.
const HATCH_PAGE_SOURCES: &[(&str, &str)] = &[
    ("hatch-share-page.php", "7a682d38749bf6cd327ecf3fa03f5bd57770d466db9eaafdc59051b7f457b2bc"),
    ("hatch-diff-lib.php", "43c31827cbd655ffdaf56d35c41f59631f7704830b74dab7c733bc502a9ed91b"),
    ("hatch-share-tust.php", "6968b5d24c2aea7a5967c251b6285fff6a8713c20884d7ac98c01f185fc1f37f"),
];

fn hatch_page_sources_ok(app: &Path) -> bool {
    HATCH_PAGE_SOURCES.iter().all(|(file, digest)| ep::file_sha256(&app.join(file)).as_deref() == Some(*digest))
}

/// The page's markup around its content (the heredoc of `hatchSharePageHtml`), read from hatch-share-page.php once its
/// digest matched (`hatch_page_sources_ok`): (before `{$label}`, between `{$label}` and `{$contentHtml}`, after).
fn share_shell(app: &Path) -> Option<&'static (String, String, String)> {
    static SHELL: OnceLock<Option<(String, String, String)>> = OnceLock::new();
    if let Some(s) = SHELL.get() {
        return s.as_ref();
    }
    let src = std::fs::read(app.join("hatch-share-page.php")).ok()?;
    if crate::core::gates::sha256_hex(&src) != HATCH_PAGE_SOURCES[0].1 {
        return None;
    }
    SHELL.get_or_init(|| parse_shell(&String::from_utf8_lossy(&src))).as_ref()
}

fn parse_shell(src: &str) -> Option<(String, String, String)> {
    let start = src.find("return <<<HTML\n")? + "return <<<HTML\n".len();
    let end = start + src[start..].find("\nHTML;")?;
    let body = &src[start..end];
    let (a, rest) = body.split_once("{$label}")?;
    let (b, c) = rest.split_once("{$contentHtml}")?;
    if [a, b, c].iter().any(|s| s.contains('$') || s.contains('\\')) {
        return None;
    }
    Some((a.to_string(), b.to_string(), c.to_string()))
}

/// One row of `hatchDiffLines`.
struct Row<'a> {
    kind: &'static str,
    text: &'a str,
    old: Option<usize>,
    new: Option<usize>,
}

/// `hatchDiffLines($old, $new)`.
fn diff_lines<'a>(old_text: &'a str, new_text: &'a str) -> Vec<Row<'a>> {
    let a: Vec<&str> = old_text.split('\n').collect();
    let b: Vec<&str> = new_text.split('\n').collect();
    let (n, m) = (a.len(), b.len());
    let mut rows = Vec::new();
    if n.saturating_mul(m) > 4_000_000 {
        for (i, l) in a.iter().enumerate() {
            rows.push(Row { kind: "remove", text: l, old: Some(i + 1), new: None });
        }
        for (j, l) in b.iter().enumerate() {
            rows.push(Row { kind: "add", text: l, old: None, new: Some(j + 1) });
        }
        return rows;
    }
    let w = m + 1;
    let mut dp = vec![0u32; (n + 1) * w];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i * w + j] = if a[i] == b[j] { dp[(i + 1) * w + j + 1] + 1 } else { dp[(i + 1) * w + j].max(dp[i * w + j + 1]) };
        }
    }
    let (mut i, mut j, mut ol, mut nl) = (0, 0, 1, 1);
    while i < n && j < m {
        if a[i] == b[j] {
            rows.push(Row { kind: "unchanged", text: a[i], old: Some(ol), new: Some(nl) });
            ol += 1;
            nl += 1;
            i += 1;
            j += 1;
        } else if dp[(i + 1) * w + j] >= dp[i * w + j + 1] {
            rows.push(Row { kind: "remove", text: a[i], old: Some(ol), new: None });
            ol += 1;
            i += 1;
        } else {
            rows.push(Row { kind: "add", text: b[j], old: None, new: Some(nl) });
            nl += 1;
            j += 1;
        }
    }
    while i < n {
        rows.push(Row { kind: "remove", text: a[i], old: Some(ol), new: None });
        ol += 1;
        i += 1;
    }
    while j < m {
        rows.push(Row { kind: "add", text: b[j], old: None, new: Some(nl) });
        nl += 1;
        j += 1;
    }
    rows
}

/// `hatchShareTustHtml($files, $label, $createdAt)` (label and date already escaped).
fn tust_html(files: &[Value], label: &str, created_at: &str) -> String {
    let (mut covers, mut cards) = (String::new(), String::new());
    let count = files.len();
    for (index, file) in files.iter().enumerate() {
        let field = |k: &str| pa::get(file, k).and_then(Value::as_str).unwrap_or("");
        let filename = h(field("filename"));
        let lang = h(field("lang"));
        let code_raw = field("code");
        let code = h(code_raw);
        let number = index + 1;
        let delay = index.min(8) * 45;
        if index < 3 {
            let preview: String = code_raw.chars().take(180).collect();
            let preview = h(&preview);
            covers.push_str(&format!("<span class=\"tust-cover tust-cover--{index}\"><span class=\"tust-cover-header\"><span>{filename}</span><span>{lang}</span></span><span class=\"tust-cover-source\">{preview}</span></span>"));
        }
        cards.push_str(&format!("<article class=\"tust-card\" style=\"--tust-delay:{delay}ms\"><header class=\"tust-card-header\"><span class=\"tust-number\">{number}</span><h2>{filename}</h2><span class=\"tust-lang\">{lang}</span></header><pre class=\"tust-source\"><code>{code}</code></pre></article>"));
    }
    format!(
        "<section class=\"tust-collection\" aria-label=\"Pila Tust\"><header class=\"tust-heading\"><p class=\"tust-eyebrow\">TUST / HASHCOD COMMAND</p><h1>{label}</h1><p>{count} bloques seleccionados <span aria-hidden=\"true\">·</span> <time>{created_at}</time></p></header>\
<details class=\"tust-stack\"><summary class=\"tust-trigger\"><span class=\"tust-covers\" aria-hidden=\"true\">{covers}</span><span class=\"tust-open-label\">Ver los {count} bloques <span class=\"tust-chevron\" aria-hidden=\"true\">↗</span></span><span class=\"tust-close-label\">Volver a apilar <span aria-hidden=\"true\">↙</span></span></summary><div class=\"tust-cards\">{cards}</div></details>\
<p class=\"tust-help\">Pulsa la pila para desplegar todos los bloques. Es una instantánea de solo lectura; el código no se ejecuta.</p></section>"
    )
}

/// `hatchSharePageHtml($share)`. `Err` where a value's string form or the page's source needs PHP.
fn share_page_html(app: &Path, share: &Value) -> Result<String, ()> {
    let shell = share_shell(app).ok_or(())?;
    let filename = h(share_str(share, "filename")?.unwrap_or("code.txt"));
    let label = h(share_str(share, "label")?.unwrap_or(&filename));
    let created_at = h(share_str(share, "createdAt")?.unwrap_or(""));
    let new_code = share_str(share, "code")?.unwrap_or("");
    let old_code = share_str(share, "oldCode")?.unwrap_or(new_code);

    let tust = pa::get(share, "kind").and_then(Value::as_str) == Some("tust")
        && pa::get(share, "version").is_some_and(|v| v.is_i64() && v.as_i64() == Some(1));
    let tust_files = if tust { hs::tust_files(pa::get(share, "files")) } else { None };
    let content = match tust_files {
        Some(files) => tust_html(&files, &label, &created_at),
        None => {
            let rows = diff_lines(old_code, new_code);
            let added = rows.iter().filter(|r| r.kind == "add").count();
            let removed = rows.iter().filter(|r| r.kind == "remove").count();
            let mut lines = String::new();
            for row in &rows {
                let marker = match row.kind {
                    "add" => "+",
                    "remove" => "-",
                    _ => " ",
                };
                let text = h(if row.text.is_empty() { "\u{a0}" } else { row.text });
                let old = row.old.map(|v| v.to_string()).unwrap_or_default();
                let new = row.new.map(|v| v.to_string()).unwrap_or_default();
                lines.push_str(&format!(
                    "<div class=\"hdv-line hdv-line--{}\"><span class=\"hdv-gutter hdv-gutter--old\">{old}</span><span class=\"hdv-gutter hdv-gutter--new\">{new}</span><span class=\"hdv-marker\">{marker}</span><span class=\"hdv-text\">{text}</span></div>",
                    row.kind
                ));
            }
            let stats = if added > 0 || removed > 0 {
                let mut s = String::new();
                if added > 0 {
                    s.push_str(&format!("<span class=\"hdv-stat hdv-stat--add\">+{added}</span>"));
                }
                if removed > 0 {
                    s.push_str(&format!("<span class=\"hdv-stat hdv-stat--remove\">-{removed}</span>"));
                }
                s
            } else {
                "<span class=\"hdv-stat hdv-stat--same\">Sin cambios</span>".to_string()
            };
            format!("<div class=\"hdv-shell\"><div class=\"hdv-header\"><div class=\"hdv-titles\"><span class=\"hdv-title\">{filename}</span><span class=\"hdv-meta\">{created_at}</span></div><div class=\"hdv-stats\">{stats}</div></div><div class=\"hdv-body\">{lines}</div></div>")
        }
    };
    Ok(format!("{}{label}{}{content}{}", shell.0, shell.1, shell.2))
}
