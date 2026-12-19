//! The administrator's gate as router.php runs it before every `/api/admin/*` route (admin-device.php `adminRequire`,
//! admin-passkey-lib.php `adminDualArmed` / `adminRequireAction`), and the router steps that come before it.
//!
//! `prelude` = router.php up to `if (adminProtectedPath($uri)) adminRequire();`: host checks, TRACE, the gates, the
//! permit check, `securityBootstrap('web')` with its blanket `OPTIONS` answer, then the admin check. The admin paths are
//! all in `$periodBootstrapRoute`, so the generic period guard never runs for them.
//!
//! What is answered here and what goes to PHP:
//! - desktop bridge: authorized, as in PHP (nothing else is read);
//! - outside the admin network (38.196.115.0/24, from Caddy's private hop header) or not same-origin: the 403, exact;
//! - a signed ticket cookie that verifies (HMAC, address, network, credential digest, expiry): authorized when its
//!   `via` is accepted — which needs `adminDualArmed()`: `false` with `HASHCOD_ADMIN_DUAL=off`, otherwise the count of
//!   enrolled passkeys in the constancias SQLite database. `Php` whenever that read could differ from PHP's or PHP would
//!   write (PostgreSQL ledger, missing database/tables, the store maintenance, `admin-dual.json` out of step);
//! - no ticket, or one that does not verify: PHP falls back to its own session (`session_start()`, session files or
//!   Redis, a new session cookie): `Php`.
//!
//! `require_action` (`adminRequireAction`): nothing to do for the desktop bridge or when dual entry is not armed;
//! armed, the per-action passkey proof (nonce claim, audit chain) is PHP's: `Php`.
//!
//! Another port of the same check exists (core/admin_session.rs, from a parallel branch); this one is kept apart under
//! its own name so both merge cleanly.

use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::Sha256;

use super::{auth, gates, phpjson, router_steps, security, Ctx, Reply, Step};
use crate::step;
use crate::State;

pub const RP: &str = "hashcodcodespace.dev";
pub const ORIGIN: &str = "https://hashcodcodespace.dev";
pub const NETWORK: &str = "38.196.115.0/24";
/// `ADMIN_COMBINED_FINGERPRINT`.
const COMBINED_FINGERPRINT: &str = "HASHCOD1:d02c7f85eccb0e8eb63f26bda3bc82fb86a6f6e80b98c2b35ff982e07c215b5b";

fn trim(s: &str) -> &str {
    router_steps::php_trim(s)
}

/// `hashcodDesktopEnabled()`.
pub fn desktop_enabled() -> bool {
    let v = std::env::var("HASHCOD_DESKTOP").unwrap_or_default();
    ["1", "true", "yes", "on"].contains(&trim(&v).to_ascii_lowercase().as_str())
}

/// `adminClientIp($_SERVER)`.
pub fn client_ip(ctx: &Ctx) -> String {
    if security::desktop_bridge_valid(ctx) {
        return "127.0.0.1".into();
    }
    if ctx.remote_addr.to_string() != "127.0.0.1" {
        return String::new();
    }
    let header = |var: &str| {
        let v = trim(&security::php_server_var(ctx, var).unwrap_or_default()).to_string();
        if security::filter_valid_ip(&v, false) { v } else { String::new() }
    };
    if std::env::var("RAILWAY_ENVIRONMENT_ID").is_ok_and(|v| !trim(&v).is_empty()) {
        return header("HTTP_X_L8_RAILWAY_REAL_IP");
    }
    if std::env::var("RENDER").as_deref() != Ok("true") {
        return String::new();
    }
    header("HTTP_X_L8_RENDER_CF_IP")
}

/// `adminIpAllowed($ip)`: an IPv4 address in 38.196.115.0/24 (or the desktop bridge).
pub fn ip_allowed(ctx: &Ctx, ip: &str) -> bool {
    security::desktop_bridge_valid(ctx)
        || (!ip.contains(':') && security::filter_valid_ip(ip, false) && ip.parse::<std::net::Ipv4Addr>().is_ok_and(|a| a.octets()[..3] == [38, 196, 115]))
}

/// `adminSameOrigin($_SERVER)`.
pub fn same_origin(ctx: &Ctx) -> bool {
    if security::desktop_bridge_valid(ctx) {
        return true;
    }
    if security::php_server_var(ctx, "HTTP_HOST").as_deref() != Some(RP) {
        return false;
    }
    if let Some(origin) = security::php_server_var(ctx, "HTTP_ORIGIN") {
        return origin == ORIGIN;
    }
    ctx.method.as_str() == "GET" && security::php_server_var(ctx, "HTTP_SEC_FETCH_SITE").as_deref() == Some("same-origin")
}

/// `adminJson($status, $body)` on top of the headers sent so far.
pub fn admin_json(ctx: &mut Ctx, status: u16, body: &Value) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("Vary", "Cookie");
    r.body = phpjson::encode(body, phpjson::UNICODE_SLASHES);
    r
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("hmac accepts any key length");
    m.update(data);
    m.finalize().into_bytes().to_vec()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// `adminTicketSigningKey()` (raw bytes; empty when no secret is set).
pub fn ticket_signing_key(ctx: &Ctx) -> Step<Vec<u8>> {
    for name in ["L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "SUPABASE_SECRET_KEY"] {
        let raw = step!(router_steps::secret_get(ctx, name, ""));
        let raw = trim(&raw);
        if !raw.is_empty() {
            return Step::Go(hmac_sha256(raw.as_bytes(), b"hashcod|admin-codekey-ticket|v1"));
        }
    }
    Step::Go(Vec::new())
}

/// `adminCredentialDigest()`.
fn credential_digest() -> String {
    gates::sha256_hex(COMBINED_FINGERPRINT.as_bytes())
}

/// The name of the ticket cookie (`adminTicketFromRequest`).
pub fn ticket_cookie_name() -> &'static str {
    if desktop_enabled() { "hashcod_desktop_admin_ticket" } else { "__Host-hashcod_admin_ticket" }
}

/// `adminBase64UrlDecode()` for a value the server itself encoded (`None`: PHP's strict decoder could read it otherwise).
fn b64url_decode(encoded: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    if !encoded.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return None;
    }
    base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(encoded).ok()
}

/// `adminTicketPayload($ticket, $ip)`.
pub fn ticket_payload(ctx: &Ctx, ticket: &str, ip: &str) -> Step<Option<Value>> {
    if ticket.is_empty() || ip.is_empty() || !ticket.contains('.') {
        return Step::Go(None);
    }
    let key = step!(ticket_signing_key(ctx));
    if key.is_empty() {
        return Step::Go(None);
    }
    let (encoded, sig) = ticket.split_once('.').unwrap();
    // `/^[a-f0-9]{64}$/` also takes a final "\n", which then fails hash_equals below: same outcome.
    if encoded.is_empty() || sig.len() < 64 || !sig[..64].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return Step::Go(None);
    }
    if sig != hex(&hmac_sha256(&key, encoded.as_bytes())) {
        return Step::Go(None);
    }
    // Signed by this server: anything below that PHP might read differently goes to PHP.
    let Some(json) = b64url_decode(encoded) else { return Step::Php };
    if json.is_empty() {
        return Step::Go(None);
    }
    let payload = match phpjson::decode(&json) {
        Ok(Some(v)) if phpjson::is_array(&v) => v,
        Ok(_) => return Step::Go(None),
        Err(_) => return Step::Php,
    };
    let int = |k: &str| phpjson::intval(phpjson::get(&payload, k));
    let string = |k: &str| phpjson::strval(phpjson::get(&payload, k));
    let (Ok(v), Ok(exp), Ok(pip), Ok(net), Ok(cred)) = (int("v"), int("exp"), string("ip"), string("net"), string("cred")) else { return Step::Php };
    let ok = v == 1 && exp > auth::now() && pip == ip && net == NETWORK && cred == credential_digest();
    Step::Go(ok.then_some(payload))
}

/// `adminDualDisabled()`.
pub fn dual_disabled(ctx: &Ctx) -> Step<bool> {
    let v = step!(router_steps::secret_get(ctx, "HASHCOD_ADMIN_DUAL", ""));
    Step::Go(["off", "0", "false", "no"].contains(&trim(&v).to_ascii_lowercase().as_str()))
}

/// The tables `constanciaDb()` and `adminPasskeyDb()` create when missing.
const DB_OBJECTS: &[(&str, &str)] = &[
    ("table", "counters"),
    ("table", "constancias"),
    ("table", "ledger"),
    ("table", "unlock_attempts"),
    ("trigger", "ledger_no_update"),
    ("trigger", "ledger_no_delete"),
    ("table", "admin_passkeys"),
    ("table", "admin_nonces"),
    ("table", "admin_audit"),
];

/// `count(adminPasskeyAll())` through `adminPasskeyDb()`, where that changes nothing; `None` otherwise (PostgreSQL,
/// a database or table PHP would create, the store maintenance that would restore or mirror).
fn passkey_count(ctx: &Ctx) -> Option<i64> {
    use super::constancia_db::cenv;
    if std::env::var("HASHCOD_SEAL_DATABASE_URL").is_ok_and(|v| !trim(&v).is_empty()) {
        return None;
    }
    let dd = cenv(ctx, "HASHCOD_SEAL_DATA_DIR", "").ok()?;
    let data_dir = if dd.is_empty() { ctx.env.app_dir.join("data_storage/constancia") } else { std::path::PathBuf::from(dd) };
    if !data_dir.is_dir() {
        return None;
    }
    let db = cenv(ctx, "HASHCOD_SEAL_DB", "").ok()?;
    let db_path = if db.is_empty() { data_dir.join("constancias.sqlite") } else { std::path::PathBuf::from(db) };
    if !db_path.is_file() {
        return None;
    }
    use rusqlite::{Connection, OpenFlags};
    let conn = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX).ok()?;
    conn.busy_timeout(std::time::Duration::from_millis(30000)).ok()?;
    let mode: String = conn.query_row("PRAGMA journal_mode", [], |r| r.get(0)).ok()?;
    if !mode.eq_ignore_ascii_case("wal") {
        return None;
    }
    for (kind, name) in DB_OBJECTS {
        let n: i64 = conn.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = ?1 AND name = ?2", [kind, name], |r| r.get(0)).ok()?;
        if n == 0 {
            return None;
        }
    }
    // constanciaStoreMaintenance: an empty ledger is restored from the mirror; queued mirror writes are retried.
    let ledger: i64 = conn.query_row("SELECT COUNT(*) FROM ledger", [], |r| r.get(0)).ok()?;
    if ledger == 0 {
        return None;
    }
    if let Ok(raw) = std::fs::read(data_dir.join("mirror-pending.json")) {
        match phpjson::decode(&raw) {
            Err(_) => return None,
            Ok(Some(v)) if phpjson::is_array(&v) && phpjson::values(&v).iter().any(|x| x.is_string()) => return None,
            _ => {}
        }
    }
    conn.query_row("SELECT COUNT(*) FROM admin_passkeys", [], |r| r.get(0)).ok()
}

/// `adminDualArmed()`: `Php` where PHP would write `admin-dual.json` or read a store Rust does not.
pub fn dual_armed(ctx: &Ctx) -> Step<bool> {
    if step!(dual_disabled(ctx)) {
        return Step::Go(false);
    }
    let Some(n) = passkey_count(ctx) else { return Step::Php };
    let armed = n > 0;
    let file = ctx.env.app_dir.join("data_storage/security/admin-dual.json");
    let old = std::fs::read(&file).ok().and_then(|raw| phpjson::decode(&raw).ok().flatten());
    match old.as_ref().and_then(|o| o.as_object()).and_then(|o| o.get("armed")) {
        Some(Value::Bool(b)) if *b == armed => Step::Go(armed),
        _ => Step::Php, // PHP rewrites the file with the new state
    }
}

/// `adminViaAccepted($via)`.
fn via_accepted(ctx: &Ctx, via: &str) -> Step<bool> {
    let armed = step!(dual_armed(ctx));
    Step::Go(!armed || via == "dual")
}

/// `adminAuthorized()`, as far as it can be decided without PHP's session: `Go(false)` = the 403.
pub fn authorized(ctx: &Ctx) -> Step<bool> {
    if security::desktop_bridge_valid(ctx) {
        return Step::Go(true);
    }
    let ip = client_ip(ctx);
    if !ip_allowed(ctx, &ip) || !same_origin(ctx) {
        return Step::Go(false);
    }
    // adminCredentialAuthorized()
    let ticket = trim(ctx.cookie(ticket_cookie_name()).unwrap_or("")).to_string();
    if !ticket.is_empty() {
        if let Some(payload) = step!(ticket_payload(ctx, &ticket, &ip)) {
            let via = match phpjson::get(&payload, "via") {
                None => "codekey".to_string(),
                Some(v) => match phpjson::strval(Some(v)) {
                    Ok(s) => s,
                    Err(_) => return Step::Php,
                },
            };
            if step!(via_accepted(ctx, &via)) {
                return Step::Go(true);
            }
        }
    }
    Step::Php // adminSession(): PHP's own session store (and possibly a new session cookie)
}

/// `adminRequire()`.
pub fn require(ctx: &mut Ctx) -> Step<()> {
    if step!(authorized(ctx)) {
        return Step::Go(());
    }
    Step::Halt(admin_json(ctx, 403, &serde_json::json!({"ok": false, "error": "Acceso administrativo restringido."})))
}

/// `adminRequireAction($action, $target)`: `Go` when PHP returns without doing anything (desktop bridge, dual entry not
/// armed); `Php` otherwise (the passkey proof, its nonce and the audit chain are PHP's).
pub fn require_action(ctx: &Ctx) -> Step<()> {
    if security::desktop_bridge_valid(ctx) || !step!(dual_armed(ctx)) {
        return Step::Go(());
    }
    Step::Php
}

/// router.php for an administrator's `/api/admin/*` route, up to (and including) `adminRequire()`.
pub async fn prelude(state: &State, ctx: &mut Ctx) -> Step<()> {
    step!(gates::router_prelude_gates_only(state, ctx).await);
    let path = gates::sync_path(&ctx.path);
    if !gates::period_bootstrap_route(&path) {
        return Step::Php; // the generic period guard would run first: not covered here
    }
    step!(gates::pqa_permit(ctx, &path));
    step!(security::bootstrap(ctx, "web"));
    if ctx.method.as_str() == "OPTIONS" {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 204;
        return Step::Halt(router_steps::with_default_content_type(r));
    }
    require(ctx)
}

/// Like `prelude`, ending in a route handler's `Step<Reply>`.
#[macro_export]
macro_rules! admin_prelude {
    ($state:expr, $ctx:expr) => {
        match $crate::core::admin_guard::prelude($state, $ctx).await {
            $crate::core::Step::Go(()) => {}
            $crate::core::Step::Halt(r) => return $crate::core::Step::Halt(r),
            $crate::core::Step::Php => return $crate::core::Step::Php,
        }
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn admin_paths_skip_the_period_guard() {
        for p in [
            "/api/admin/nodes", "/api/admin/node", "/api/admin/node-reports", "/api/admin/node-report", "/api/admin/raas-spend", "/api/admin/raas-payment",
            "/api/admin/raas-prices", "/api/admin/dokploy", "/api/admin/search", "/api/admin/search-answer", "/api/admin/mrn", "/api/admin/minired",
            "/api/admin/dgii-listado", "/api/admin/notify", "/api/admin/consigna", "/api/admin/inbox-send", "/api/admin/ccs", "/api/admin/intake",
            "/api/admin/intake/open", "/api/admin/intake/file", "/api/admin/intake/key", "/api/admin/intake/delete",
        ] {
            assert!(gates::period_bootstrap_route(p), "{p}");
        }
    }

    #[test]
    fn digest_and_b64() {
        assert_eq!(credential_digest().len(), 64);
        assert_eq!(b64url_decode("eyJ2IjoxfQ").unwrap(), br#"{"v":1}"#);
        assert!(b64url_decode("ey=J").is_none());
    }
}
