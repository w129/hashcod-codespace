//! The administrator's session check (admin-device.php `adminClientIp`, `adminIpAllowed`, `adminSameOrigin`, `adminJson`,
//! `adminTicketPayload`, `adminCredentialAuthorized`, `adminAuthorized`, `adminRequire`; admin-passkey-lib.php
//! `adminDualDisabled`, `adminDualArmed`, `adminRequireAction`), shared by every `/api/admin/*` route answered in Rust.
//!
//! What is reproduced exactly:
//!   - the desktop bridge (always authorized), the client address and the admin network (`38.196.115.0/24`), the
//!     same-origin test;
//!   - the signed HttpOnly ticket (`__Host-hashcod_admin_ticket`, HMAC-SHA256 under a key derived from
//!     `L8_AUTH_PEPPER` / `L8_VAULT_MASTER_KEY` / `SUPABASE_SECRET_KEY`), with every check of `adminTicketPayload`;
//!   - `adminViaAccepted`: `HASHCOD_ADMIN_DUAL=off` (no database read), or the passkey count in the constancia SQLite
//!     database when PHP's `constanciaDb()` would only read it (and the `data_storage/security/admin-dual.json` note PHP
//!     rewrites when the answer changed, written only once the request is answered here: `Admin::finish`).
//!
//! `Step::Php` (decided before anything is written) where PHP would read something Rust cannot: the PHP session that
//! backs a request without a valid ticket (`adminSession()`, files or Redis), the constancia database in PostgreSQL or
//! one PHP would create, migrate or repair first, and every per-action proof once dual entry is armed (single-use
//! nonces and the hash-chained audit log are written in that database).
//!
//! Use: `let mut admin = Admin::new();` then `step!(admin.require(ctx))` (or `credential_authorized`), and answer
//! through `admin.finish(ctx, step)`.

use std::path::PathBuf;

use hmac::{Hmac, Mac};
use serde_json::{Map, Value};
use sha2::Sha256;

use super::{phpjson, security, Ctx, Reply, Step};
use crate::step;

pub const RP: &str = "hashcodcodespace.dev";
pub const ORIGIN: &str = "https://hashcodcodespace.dev";
pub const NETWORK: &str = "38.196.115.0/24";
/// `ADMIN_SESSION_TTL`.
#[allow(dead_code)]
pub const SESSION_TTL: i64 = 86400;
const COMBINED_FINGERPRINT: &str = "HASHCOD1:d02c7f85eccb0e8eb63f26bda3bc82fb86a6f6e80b98c2b35ff982e07c215b5b";

fn trim(s: &str) -> &str {
    super::env::php_trim(s)
}

fn hmac_raw(key: &[u8], msg: &[u8]) -> Vec<u8> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("any key length works");
    mac.update(msg);
    mac.finalize().into_bytes().to_vec()
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `hashcodDesktopEnabled()`.
pub fn desktop_enabled() -> bool {
    std::env::var("HASHCOD_DESKTOP").is_ok_and(|v| ["1", "true", "yes", "on"].contains(&trim(&v).to_ascii_lowercase().as_str()))
}

/// `hashcodDesktopBridgeValid()`.
pub fn desktop(ctx: &Ctx) -> bool {
    security::desktop_bridge_valid(ctx)
}

/// `adminClientIp($_SERVER)`.
pub fn client_ip(ctx: &Ctx) -> String {
    if desktop(ctx) {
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

/// `adminIpAllowed($ip)`: an IPv4 address in 38.196.115.0/24, or the desktop bridge.
pub fn ip_allowed(ctx: &Ctx, ip: &str) -> bool {
    desktop(ctx) || (!ip.contains(':') && security::filter_valid_ip(ip, false) && ip.parse::<std::net::Ipv4Addr>().is_ok_and(|a| a.octets()[..3] == [38, 196, 115]))
}

/// `adminSameOrigin($_SERVER)`.
pub fn same_origin(ctx: &Ctx) -> bool {
    if desktop(ctx) {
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
pub fn json_reply(ctx: &mut Ctx, status: u16, body: &Value) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("Vary", "Cookie");
    r.body = phpjson::encode(body, phpjson::UNICODE_SLASHES);
    r
}

/// `substr(hash('sha256', 'admin-audit|' . adminClientIp($_SERVER)), 0, 16)`: how the audit and the grants name the admin.
#[allow(dead_code)]
pub fn audit_admin(ctx: &Ctx) -> String {
    super::gates::sha256_hex(format!("admin-audit|{}", client_ip(ctx)).as_bytes())[..16].to_string()
}

/// `adminCredentialDigest()`.
fn credential_digest() -> String {
    super::gates::sha256_hex(COMBINED_FINGERPRINT.as_bytes())
}

/// `adminTicketSigningKey()` (`None`: PHP's `''`).
pub fn ticket_signing_key(ctx: &Ctx) -> Step<Option<Vec<u8>>> {
    for name in ["L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "SUPABASE_SECRET_KEY"] {
        let Ok(raw) = ctx.env.secret(name) else { return Step::Php };
        let raw = trim(&raw);
        if !raw.is_empty() {
            return Step::Go(Some(hmac_raw(raw.as_bytes(), b"hashcod|admin-codekey-ticket|v1")));
        }
    }
    Step::Go(None)
}

/// `adminTicketFromRequest()`.
pub fn ticket_from_request(ctx: &Ctx) -> String {
    let name = if desktop_enabled() { "hashcod_desktop_admin_ticket" } else { "__Host-hashcod_admin_ticket" };
    trim(ctx.cookie(name).unwrap_or("")).to_string()
}

/// `adminBase64UrlDecode()` of text this server signed (`None`: PHP's `''`).
fn b64url_decode(s: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    let mut t = s.replace('-', "+").replace('_', "/");
    let pad = t.len() % 4;
    if pad != 0 {
        t.push_str(&"=".repeat(4 - pad));
    }
    base64::engine::general_purpose::STANDARD.decode(t).ok()
}

/// `adminTicketPayload($ticket, $ip)`: the verified payload, or `None`.
pub fn ticket_payload(ctx: &Ctx, ticket: &str, ip: &str) -> Step<Option<Map<String, Value>>> {
    if ticket.is_empty() || ip.is_empty() || !ticket.contains('.') {
        return Step::Go(None);
    }
    let Some(key) = step!(ticket_signing_key(ctx)) else { return Step::Go(None) };
    let (encoded, sig) = ticket.split_once('.').expect("checked above");
    if encoded.is_empty() || sig.len() != 64 || !sig.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return Step::Go(None);
    }
    if hex(&hmac_raw(&key, encoded.as_bytes())) != sig {
        return Step::Go(None);
    }
    // From here the payload is one this server signed (only the holder of the key could make the signature).
    let Some(json) = b64url_decode(encoded).filter(|j| !j.is_empty()) else { return Step::Go(None) };
    let payload = match phpjson::decode(&json) {
        Err(_) => return Step::Php,
        Ok(Some(Value::Object(m))) => m,
        Ok(Some(Value::Array(_))) => return Step::Php, // a list is a PHP array too; never signed in practice
        Ok(_) => return Step::Go(None),
    };
    let int = |k: &str| phpjson::intval(payload.get(k));
    let string = |k: &str| phpjson::strval(payload.get(k));
    let (Ok(v), Ok(exp), Ok(pip), Ok(net), Ok(cred)) = (int("v"), int("exp"), string("ip"), string("net"), string("cred")) else { return Step::Php };
    let ok = v == 1 && exp > super::auth::now() && pip == ip && net == NETWORK && cred == credential_digest();
    Step::Go(ok.then_some(payload))
}

/// `adminDualDisabled()`.
pub fn dual_disabled(ctx: &Ctx) -> Step<bool> {
    let Ok(v) = ctx.env.secret("HASHCOD_ADMIN_DUAL") else { return Step::Php };
    Step::Go(["off", "0", "false", "no"].contains(&trim(&v).to_ascii_lowercase().as_str()))
}

/// The number of enrolled passkeys, read from the constancia SQLite database the way `adminPasskeyDb()` (that is,
/// `constanciaDb()` and three `CREATE TABLE IF NOT EXISTS`) would open it, when that opening only reads. `Php`
/// otherwise: PostgreSQL, a database or table PHP would create, the store maintenance PHP would run first.
fn passkey_count(ctx: &Ctx) -> Step<i64> {
    use super::constancia_db::cenv;
    use rusqlite::{Connection, OpenFlags};
    if std::env::var("HASHCOD_SEAL_DATABASE_URL").is_ok_and(|v| !trim(&v).is_empty()) {
        return Step::Php;
    }
    let (Ok(dd), Ok(db)) = (cenv(ctx, "HASHCOD_SEAL_DATA_DIR", ""), cenv(ctx, "HASHCOD_SEAL_DB", "")) else { return Step::Php };
    let data_dir = if dd.is_empty() { ctx.env.app_dir.join("data_storage/constancia") } else { PathBuf::from(dd) };
    if !data_dir.is_dir() {
        return Step::Php; // constanciaDataDir() would create it
    }
    let path = if db.is_empty() { data_dir.join("constancias.sqlite") } else { PathBuf::from(db) };
    if !path.is_file() {
        return Step::Php;
    }
    let read = || -> Result<i64, ()> {
        let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(|_| ())?;
        conn.busy_timeout(std::time::Duration::from_millis(30000)).map_err(|_| ())?;
        let mode: String = conn.query_row("PRAGMA journal_mode", [], |r| r.get(0)).map_err(|_| ())?;
        if !mode.eq_ignore_ascii_case("wal") {
            return Err(());
        }
        let has = |kind: &str, name: &str| -> Result<bool, ()> {
            conn.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = ?1 AND name = ?2", [kind, name], |r| r.get::<_, i64>(0)).map(|n| n > 0).map_err(|_| ())
        };
        for (kind, name) in [
            ("table", "counters"), ("table", "constancias"), ("table", "ledger"), ("table", "unlock_attempts"), ("trigger", "ledger_no_update"),
            ("trigger", "ledger_no_delete"), ("table", "admin_passkeys"), ("table", "admin_nonces"), ("table", "admin_audit"),
        ] {
            if !has(kind, name)? {
                return Err(());
            }
        }
        // constanciaStoreMaintenance(): an empty ledger is rebuilt from the mirror, queued mirror writes are retried.
        let ledger: i64 = conn.query_row("SELECT COUNT(*) FROM ledger", [], |r| r.get(0)).map_err(|_| ())?;
        if ledger == 0 {
            return Err(());
        }
        conn.query_row("SELECT COUNT(*) FROM admin_passkeys", [], |r| r.get(0)).map_err(|_| ())
    };
    if let Ok(raw) = std::fs::read(data_dir.join("mirror-pending.json")) {
        match phpjson::decode(&raw) {
            Err(_) => return Step::Php,
            Ok(Some(v)) if phpjson::is_array(&v) && phpjson::values(&v).iter().any(|x| x.is_string()) => return Step::Php,
            _ => {}
        }
    }
    match read() {
        Ok(n) => Step::Go(n),
        Err(()) => Step::Php,
    }
}

/// One request's view of the admin session (PHP's per-request `static $known` of `adminDualArmed`, and the note it
/// writes, held until the request is answered here).
#[derive(Default)]
pub struct Admin {
    armed: Option<bool>,
    note: Option<bool>,
}

impl Admin {
    pub fn new() -> Admin {
        Admin::default()
    }

    /// `adminDualArmed()`.
    pub fn dual_armed(&mut self, ctx: &Ctx) -> Step<bool> {
        if let Some(a) = self.armed {
            return Step::Go(a);
        }
        if step!(dual_disabled(ctx)) {
            self.armed = Some(false);
            return Step::Go(false);
        }
        let armed = step!(passkey_count(ctx)) > 0;
        let file = note_file(ctx);
        let old = std::fs::read(&file).ok().and_then(|raw| phpjson::decode(&raw).ok().flatten());
        let same = old.as_ref().is_some_and(|o| phpjson::is_array(o) && phpjson::get(o, "armed") == Some(&Value::Bool(armed)));
        if !same {
            self.note = Some(armed);
        }
        self.armed = Some(armed);
        Step::Go(armed)
    }

    /// `adminViaAccepted($via)`.
    fn via_accepted(&mut self, ctx: &Ctx, via: &str) -> Step<bool> {
        Step::Go(!step!(self.dual_armed(ctx)) || via == "dual")
    }

    /// `adminCredentialAuthorized()`: network + signed ticket. Without a valid ticket PHP opens its session: `Php`.
    pub fn credential_authorized(&mut self, ctx: &Ctx) -> Step<bool> {
        if desktop(ctx) {
            return Step::Go(true);
        }
        let ip = client_ip(ctx);
        if !ip_allowed(ctx, &ip) {
            return Step::Go(false);
        }
        let ticket = ticket_from_request(ctx);
        if !ticket.is_empty() {
            if let Some(payload) = step!(ticket_payload(ctx, &ticket, &ip)) {
                let via = match payload.get("via") {
                    None | Some(Value::Null) => "codekey".to_string(),
                    v => match phpjson::strval(v) {
                        Ok(s) => s,
                        Err(_) => return Step::Php,
                    },
                };
                if step!(self.via_accepted(ctx, &via)) {
                    return Step::Go(true);
                }
            }
        }
        Step::Php // adminSession(): the PHP session decides
    }

    /// `adminAuthorized()`.
    pub fn authorized(&mut self, ctx: &Ctx) -> Step<bool> {
        if desktop(ctx) {
            return Step::Go(true);
        }
        if !ip_allowed(ctx, &client_ip(ctx)) || !same_origin(ctx) {
            return Step::Go(false);
        }
        self.credential_authorized(ctx)
    }

    /// `adminRequire()`: halts with PHP's 403 when the request is not the administrator's.
    pub fn require(&mut self, ctx: &mut Ctx) -> Step<()> {
        if step!(self.authorized(ctx)) {
            return Step::Go(());
        }
        let reply = json_reply(ctx, 403, &serde_json::json!({"ok": false, "error": "Acceso administrativo restringido."}));
        Step::Halt(self.commit_into(ctx, reply))
    }

    /// `adminRequireAction($action, $target)`: nothing to prove for the desktop bridge or without dual entry; with dual
    /// entry armed the proof claims a nonce and writes the audit chain in the database: `Php`.
    pub fn require_action(&mut self, ctx: &Ctx) -> Step<()> {
        if desktop(ctx) || !step!(self.dual_armed(ctx)) {
            return Step::Go(());
        }
        Step::Php
    }

    fn commit_into(&mut self, ctx: &Ctx, reply: Reply) -> Reply {
        self.commit(ctx);
        reply
    }

    /// Writes what PHP would have written while checking (the dual-entry note), once Rust answers the request.
    pub fn commit(&mut self, ctx: &Ctx) {
        if let Some(armed) = self.note.take() {
            let file = note_file(ctx);
            if let Some(dir) = file.parent() {
                super::state_files::mkdir_0700(dir);
            }
            let body = format!(r#"{{"armed":{armed},"at":{}}}"#, super::auth::now());
            let _ = super::constancia_db::put_locked(&file, body.as_bytes());
        }
    }

    /// Commits unless the request goes to PHP.
    pub fn finish(&mut self, ctx: &Ctx, step: Step<Reply>) -> Step<Reply> {
        if !matches!(step, Step::Php) {
            self.commit(ctx);
        }
        step
    }
}

fn note_file(ctx: &Ctx) -> PathBuf {
    ctx.env.app_dir.join("data_storage/security/admin-dual.json")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn b64url() {
        assert_eq!(b64url_decode("eyJ2IjoxfQ").unwrap(), br#"{"v":1}"#);
        assert!(b64url_decode("!!").is_none());
    }

    #[test]
    fn digest() {
        assert_eq!(credential_digest().len(), 64);
    }
}
