//! `/api/cloudflare/turnstile/config` (cloudflare-turnstile.php, `cfTurnstileHandleApi`): whether Turnstile is on and
//! its public site key.
//!
//! router.php only exempts this path from the period guard; it answers it at the very end, through api.php. So after
//! `gates::router_prelude` (web bootstrap, whose Turnstile bucket counts the request once) this runs what api.php does
//! first: `loadEnvFile()`, `securityBootstrap('api')` (the same bucket counts it again), `ob_start('ob_gzhandler')`,
//! the `mkdir` of `data_storage/`, `uploads/` and `data_storage/repos/`, and `new SuperGlobalDatabase()`, which opens
//! `data_storage/super_database.sqlite` in WAL mode and creates its table if missing; then the config itself, pretty
//! printed, and the `Vary: Accept-Encoding` the gzip handler adds to uncompressed output.
//!
//! `Step::Php` (before anything is counted): an env file to load, a client that accepts gzip or deflate (PHP compresses
//! the answer with zlib), and a database that opening could change (missing, not yet in WAL mode, its table not in the
//! first page, or a WAL file present that PHP would checkpoint).

use std::io::Read;

use serde_json::Value;

use super::{Fut, Route};
use crate::core::{env, phpjson, security, supabase_cfg, Ctx, Reply, Step};
use crate::{step, State};

const PATH: &str = "/api/cloudflare/turnstile/config";

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: 65_536 })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method == hyper::Method::HEAD;
        crate::core::router_steps::head_without_body(head, serve(ctx))
    })
}

/// `php_zlib_output_encoding()`: `$_SERVER['HTTP_ACCEPT_ENCODING']` holds `gzip` or `deflate` (case-sensitive).
fn compresses(ctx: &Ctx) -> bool {
    let wants = |v: &str| v.contains("gzip") || v.contains("deflate");
    security::php_server_var(ctx, "HTTP_ACCEPT_ENCODING").is_some_and(|v| wants(&v))
        || ctx.headers.get_all("accept-encoding").iter().any(|v| wants(&String::from_utf8_lossy(v.as_bytes())))
}

/// Opening the database (`PRAGMA journal_mode = WAL`, `CREATE TABLE IF NOT EXISTS global_files`) changes nothing: it is
/// in WAL mode, page 1 (where SQLite keeps a small schema) already defines the table, and no WAL file is waiting.
fn database_settled(ctx: &Ctx) -> bool {
    let db = ctx.env.app_dir.join("data_storage/super_database.sqlite");
    let wal = ctx.env.app_dir.join("data_storage/super_database.sqlite-wal");
    if wal.exists() {
        return false;
    }
    let Ok(mut f) = std::fs::File::open(&db) else { return false };
    let mut header = [0u8; 100];
    if f.read_exact(&mut header).is_err() || &header[..16] != b"SQLite format 3\0" || header[18] != 2 || header[19] != 2 {
        return false;
    }
    let page_size = match u16::from_be_bytes([header[16], header[17]]) {
        1 => 65_536usize,
        n => n as usize,
    };
    let mut page = vec![0u8; page_size.saturating_sub(100)];
    if f.read_exact(&mut page).is_err() {
        return false;
    }
    page.windows(25).any(|w| w == b"CREATE TABLE global_files")
}

/// `@mkdir($dir, 0777, true)` when missing.
fn mkdir_0777(dir: &std::path::Path) {
    if !dir.exists() {
        let mut b = std::fs::DirBuilder::new();
        b.recursive(true);
        std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o777);
        let _ = b.create(dir);
    }
}

/// One key as `cfTurnstileConfig()` resolves it: the secret file, then `secretGet`, then `envValue`, then `getenv`, each
/// later non-empty value winning.
fn config_key(ctx: &Ctx, name: &str) -> Step<String> {
    let mut key = String::new();
    for file in [name.to_string(), name.to_ascii_lowercase()] {
        if let Ok(raw) = std::fs::read(ctx.env.secrets_dir.join(file)) {
            let v = env::sanitize(&String::from_utf8_lossy(&raw));
            if !v.is_empty() {
                key = v;
            }
            break;
        }
    }
    let Ok(v) = ctx.env.secret(name) else { return Step::Php };
    let v = env::sanitize(&v);
    if !v.is_empty() {
        key = v;
    }
    let v = env::sanitize(&ctx.env.value(name));
    if !v.is_empty() {
        key = v;
    }
    let v = env::sanitize(&std::env::var(name).unwrap_or_default());
    if !v.is_empty() {
        key = v;
    }
    Step::Go(env::sanitize(&key))
}

/// `cfTurnstileIsEnabled()`: both keys set and not the desktop bridge. `Php` where `loadEnvFile()` would load a file.
pub(super) fn turnstile_enabled(ctx: &Ctx) -> Step<bool> {
    if supabase_cfg::env_files_present(&ctx.env) {
        return Step::Php;
    }
    let site = step!(config_key(ctx, "CF_TURNSTILE_SITE_KEY"));
    let secret = step!(config_key(ctx, "CF_TURNSTILE_SECRET_KEY"));
    Step::Go(!empty(&site) && !empty(&secret) && !security::desktop_bridge_valid(ctx))
}

/// PHP `empty()` of a string.
fn empty(s: &str) -> bool {
    s.is_empty() || s == "0"
}

pub fn serve(ctx: &mut Ctx) -> Step<Reply> {
    if supabase_cfg::env_files_present(&ctx.env) || compresses(ctx) || !database_settled(ctx) {
        return Step::Php;
    }
    let site = step!(config_key(ctx, "CF_TURNSTILE_SITE_KEY"));
    let secret = step!(config_key(ctx, "CF_TURNSTILE_SECRET_KEY"));
    step!(security::bootstrap(ctx, "api"));
    let app = ctx.env.app_dir.clone();
    for dir in [app.join("data_storage"), app.join("uploads"), app.join("data_storage/repos")] {
        mkdir_0777(&dir);
    }
    let desktop = security::desktop_bridge_valid(ctx);
    let enabled = !empty(&site) && !empty(&secret) && !desktop;
    let site_key = if desktop { String::new() } else { site };
    let key_json = String::from_utf8(phpjson::encode(&Value::String(site_key), phpjson::SLASHES)).unwrap_or_default();
    let body = format!(
        "{{\n    \"ok\": true,\n    \"enabled\": {enabled},\n    \"site_key\": {key_json},\n    \"desktop_bypass\": {desktop},\n    \"service\": \"Cloudflare Turnstile\",\n    \"status\": \"{}\"\n}}",
        if desktop { "desktop-local" } else { "active" }
    );
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 200;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.add_header("Vary", "Accept-Encoding");
    r.body = body.into_bytes();
    Step::Go(r)
}
