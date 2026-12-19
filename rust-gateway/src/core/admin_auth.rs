//! The administrator's access (admin-device.php, admin-key-lib.php, admin-passkey-lib.php) as the routes ported to
//! Rust use it: the authorized network, the signed ticket cookie, the PHP session (core/admin_session.rs), the
//! ML-DSA-87 key entry (verified by scripts/mldsa87_access.py, the program PHP runs), the WebAuthn passkeys (CBOR,
//! COSE ES256, ECDSA P-256 with ring), the stateless HMAC tokens, the single-use nonces and the hash-chained audit log
//! (both in the constancias database, as PHP keeps them).
//!
//! `Admin::prepare` decides, before anything is written, whether PHP must answer: Redis configured (the session, the
//! nonce claims), a secret only PHP reads, a session holding non-scalar values, the constancias database not in the
//! state PHP would merely open (PostgreSQL, missing, a table or trigger missing, an empty ledger or queued mirror
//! writes), and the desktop app's bridge (the caller answers its early cases itself).

use std::path::{Path, PathBuf};

use hmac::{Hmac, Mac};
use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use super::admin_session::{self, Probe, Session};
use super::php_session::PVal;
use super::router_steps::php_intval;
use super::{phpjson, security, Ctx, Reply, Step};

pub const RP: &str = "hashcodcodespace.dev";
pub const ORIGIN: &str = "https://hashcodcodespace.dev";
pub const NETWORK: &str = "38.196.115.0/24";
pub const SESSION_TTL: i64 = 86400;
pub const KEY_MAX_BYTES: usize = 16384;
pub const KEY_CHALLENGE_TTL: i64 = 120;
const KEY_PUBLIC_BYTES: usize = 2592;
const KEY_SIGNATURE_BYTES: usize = 4627;
pub const PASSKEY_CHALLENGE_TTL: i64 = 120;
pub const PASSKEY_HALF_TTL: i64 = 180;
pub const ACTION_TTL: i64 = 60;
pub const PASSKEY_MAX: usize = 5;
pub const ACTIONS: &[&str] = &[
    "account-delete", "pro-grant", "pro-revoke", "addon-grant", "addon-revoke", "passkey-remove", "market-save", "market-import", "market-tick",
    "minired-assign", "dokploy-app-delete", "raas-payment", "raas-price", "intake-delete", "intake-key",
];
pub const GRANT_ACTIONS: &[&str] = &["raas-price"];

pub const CODEKEY_FILENAME: &str = "OnIPFeJKssih4mbNLCYXnct6a1L_q84po-KVfKPZInHYbhNJ8OR2n3M2zFJ2zZeK9bqkcmilS1li-3DrTsaUIg.ipynb";
const CODEKEY_FORMAT: &str = "HASHCOD-CODEKEY-IPYNB-1";
const CODEKEY_SCHEME: &str = "HASHCOD-DUAL-FINGERPRINT-1";
const CODEKEY_FINGERPRINT: &str = "CODEKEY1:8ccbe307c4199695282e0de07a7a474537d99edf915e71bba5f4f88c6ecff94d";
const JUPYTER_FINGERPRINT: &str = "JUPYTER1:d185f92f42837d6a3dbea6dc3bf2a26a348e2df7aa8cdadeb9acf3b2a88c9c56";
const COMBINED_FINGERPRINT: &str = "HASHCOD1:d02c7f85eccb0e8eb63f26bda3bc82fb86a6f6e80b98c2b35ff982e07c215b5b";

/* ---------------------------------------------------------------- small helpers ---------------------------------------------------------------- */

pub fn now() -> i64 {
    super::auth::now()
}

pub fn sha256_hex(data: &[u8]) -> String {
    hex(&Sha256::digest(data))
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn hmac_raw(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("any key length");
    m.update(data);
    m.finalize().into_bytes().to_vec()
}

pub fn hmac_hex(key: &[u8], data: &[u8]) -> String {
    hex(&hmac_raw(key, data))
}

/// `hash_equals($known, $user)`.
pub fn hash_equals(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn random_hex(n: usize) -> String {
    let mut buf = vec![0u8; n];
    getrandom::getrandom(&mut buf).expect("system randomness");
    hex(&buf)
}

/// `adminBase64UrlEncode()`.
pub fn b64url(raw: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(raw).replace('+', "-").replace('/', "_").trim_end_matches('=').to_string()
}

/// `adminBase64UrlDecode()`: '' when it does not decode.
pub fn b64url_decode(s: &str) -> Vec<u8> {
    let mut e = s.replace('-', "+").replace('_', "/");
    let pad = e.len() % 4;
    if pad != 0 {
        e.push_str(&"=".repeat(4 - pad));
    }
    super::env::php_base64_decode_strict(e.as_bytes()).unwrap_or_default()
}

/// `json_encode($v, JSON_UNESCAPED_SLASHES)`.
pub fn json_slashes(v: &Value) -> String {
    String::from_utf8(phpjson::encode(v, phpjson::SLASHES)).unwrap_or_default()
}

/// `adminJson($status, $body)` on top of the headers sent so far.
pub fn admin_json(mut r: Reply, status: u16, body: &Value) -> Reply {
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("Vary", "Cookie");
    r.body = phpjson::encode(body, phpjson::UNICODE_SLASHES);
    r
}

pub fn desktop_enabled() -> bool {
    let v = std::env::var("HASHCOD_DESKTOP").unwrap_or_default();
    ["1", "true", "yes", "on"].contains(&super::env::php_trim(&v).to_ascii_lowercase().as_str())
}

/// `adminClientIp($_SERVER)`.
pub fn client_ip(ctx: &Ctx, desktop: bool) -> String {
    if desktop {
        return "127.0.0.1".into();
    }
    if ctx.remote_addr.to_string() != "127.0.0.1" {
        return String::new();
    }
    let header = |var: &str| {
        let v = super::env::php_trim(&security::php_server_var(ctx, var).unwrap_or_default()).to_string();
        if security::filter_valid_ip(&v, false) { v } else { String::new() }
    };
    if std::env::var("RAILWAY_ENVIRONMENT_ID").is_ok_and(|v| !super::env::php_trim(&v).is_empty()) {
        return header("HTTP_X_L8_RAILWAY_REAL_IP");
    }
    if std::env::var("RENDER").as_deref() != Ok("true") {
        return String::new();
    }
    header("HTTP_X_L8_RENDER_CF_IP")
}

/// `adminIpAllowed($ip)`.
pub fn ip_allowed(ip: &str, desktop: bool) -> bool {
    desktop || (!ip.contains(':') && security::filter_valid_ip(ip, false) && ip.parse::<std::net::Ipv4Addr>().is_ok_and(|a| a.octets()[..3] == [38, 196, 115]))
}

/// `adminSameOrigin($_SERVER)`.
pub fn same_origin(ctx: &Ctx, desktop: bool) -> bool {
    if desktop {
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

pub fn credential_digest() -> String {
    sha256_hex(COMBINED_FINGERPRINT.as_bytes())
}

/// `setcookie($name, $value, [expires, path /, secure, httponly, samesite Strict])`.
pub fn set_cookie(out: &mut Reply, name: &str, value: &str, expires: i64, secure: bool) {
    if let Some(h) = super::auth::setcookie_header(name, value, expires, "/", secure, true, "Strict", now()) {
        out.add_header("Set-Cookie", h);
    }
}

/* ---------------------------------------------------------------- the database (constanciaDb + adminPasskeyDb) ---------------------------------------------------------------- */

/// `constanciaDb()` where it only opens what exists (see the module notes); `None` where PHP would do more.
fn open_db(ctx: &Ctx) -> Option<Connection> {
    use super::constancia_db::cenv;
    if std::env::var("HASHCOD_SEAL_DATABASE_URL").map(|v| !super::env::php_trim(&v).is_empty()).unwrap_or(false) {
        return None;
    }
    let dd = cenv(ctx, "HASHCOD_SEAL_DATA_DIR", "").ok()?;
    let data_dir = if dd.is_empty() { ctx.env.app_dir.join("data_storage/constancia") } else { PathBuf::from(dd) };
    if !data_dir.is_dir() {
        return None;
    }
    let db = cenv(ctx, "HASHCOD_SEAL_DB", "").ok()?;
    let path = if db.is_empty() { data_dir.join("constancias.sqlite") } else { PathBuf::from(db) };
    if !path.is_file() {
        return None;
    }
    let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX).ok()?;
    conn.busy_timeout(std::time::Duration::from_millis(30000)).ok()?;
    let mode: String = conn.query_row("PRAGMA journal_mode", [], |r| r.get(0)).ok()?;
    if !mode.eq_ignore_ascii_case("wal") {
        return None;
    }
    conn.execute_batch("PRAGMA synchronous=FULL;").ok()?;
    for (kind, name) in [("table", "counters"), ("table", "constancias"), ("table", "ledger"), ("table", "unlock_attempts"), ("trigger", "ledger_no_update"), ("trigger", "ledger_no_delete")] {
        let n: i64 = conn.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = ?1 AND name = ?2", [kind, name], |r| r.get(0)).ok()?;
        if n == 0 {
            return None;
        }
    }
    let n: i64 = conn.query_row("SELECT COUNT(*) FROM ledger", [], |r| r.get(0)).ok()?;
    if n == 0 {
        return None; // constanciaRestoreFromMirror
    }
    if let Ok(raw) = std::fs::read(data_dir.join("mirror-pending.json")) {
        match phpjson::decode(&raw) {
            Err(_) => return None,
            Ok(Some(v)) if phpjson::is_array(&v) && phpjson::values(&v).iter().any(|x| x.is_string()) => return None,
            _ => {}
        }
    }
    Some(conn)
}

/// The arguments of `adminKeyVerifySignature()` once the challenge checks passed.
pub struct KeyVerify {
    app: PathBuf,
    public_key: String,
    message: String,
    signature: String,
}

impl KeyVerify {
    pub async fn verify(self) -> bool {
        super::pq_script::admin_verify(&self.app, &self.public_key, &self.message, &self.signature).await
    }
}

/// One row of `admin_passkeys`.
#[derive(Debug, Clone)]
pub struct Passkey {
    pub id: String,
    pub pem: String,
    pub sign_count: i64,
    pub label: String,
    pub created_at: i64,
    pub last_used_at: i64,
}

/* ---------------------------------------------------------------- the request's admin state ---------------------------------------------------------------- */

pub struct Admin {
    pub desktop: bool,
    pub ip: String,
    app: PathBuf,
    sign_key: Vec<u8>,
    key_pub: String,
    dual_disabled: bool,
    probe: Option<Probe>,
    pub session: Option<Session>,
    session_cookie: String,
    dual: Option<bool>,
    db: Connection,
    db_ready: bool,
    secure: bool,
}

/// `secretGet($name, '')`, `Php` where only PHP reads it.
fn secret(ctx: &Ctx, name: &str) -> Step<String> {
    match ctx.env.secret(name) {
        Ok(v) => Step::Go(v),
        Err(_) => Step::Php,
    }
}

impl Admin {
    /// Everything PHP might read from a store only it reaches, decided before any side effect (module notes).
    pub fn prepare(ctx: &Ctx) -> Step<Admin> {
        let desktop = security::desktop_bridge_valid(ctx);
        if desktop || security::shared_state_configured() {
            return Step::Php;
        }
        let mut sign_key = Vec::new();
        for name in ["L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "SUPABASE_SECRET_KEY"] {
            let raw = crate::step!(secret(ctx, name));
            let raw = super::env::php_trim(&raw);
            if !raw.is_empty() {
                sign_key = hmac_raw(raw.as_bytes(), b"hashcod|admin-codekey-ticket|v1");
                break;
            }
        }
        let pk: String = crate::step!(secret(ctx, "HASHCOD_ADMIN_PUBKEY_B64")).chars().filter(|c| !matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0B' | '\x0C')).collect();
        let key_pub = match super::env::php_base64_decode_strict(pk.as_bytes()) {
            Some(raw) if raw.len() == KEY_PUBLIC_BYTES => pk,
            _ => String::new(),
        };
        let dual_raw = crate::step!(secret(ctx, "HASHCOD_ADMIN_DUAL"));
        let dual_disabled = ["off", "0", "false", "no"].contains(&super::env::php_trim(&dual_raw).to_ascii_lowercase().as_str());
        let app = ctx.env.app_dir.clone();
        let cookie = ctx.cookie(admin_session::cookie_name(false)).map(str::to_string);
        let probe = admin_session::probe(&app, cookie.as_deref());
        if matches!(probe, Probe::Unsupported) {
            return Step::Php;
        }
        let Some(db) = open_db(ctx) else { return Step::Php };
        Step::Go(Admin {
            desktop,
            ip: client_ip(ctx, desktop),
            app,
            sign_key,
            key_pub,
            dual_disabled,
            probe: Some(probe),
            session: None,
            session_cookie: cookie.unwrap_or_default(),
            dual: None,
            db,
            db_ready: false,
            secure: true,
        })
    }

    pub fn app(&self) -> &Path {
        &self.app
    }

    pub fn has_sign_key(&self) -> bool {
        !self.sign_key.is_empty()
    }

    /// `adminSession()`.
    pub fn session(&mut self, ctx: &mut Ctx) -> Option<&mut Session> {
        if self.session.is_none() {
            let probe = self.probe.take()?;
            self.session = Session::start(&self.app, &probe, false, &mut ctx.out);
        }
        self.session.as_mut()
    }

    /// The end of the request: the session is written (`session_write_close`).
    pub fn finish(mut self) {
        if let Some(s) = self.session.take() {
            s.close();
        }
    }

    /// `session_id()` (after `adminSession()`).
    pub fn session_id(&mut self, ctx: &mut Ctx) -> String {
        self.session(ctx).map(|s| s.id.clone()).unwrap_or_default()
    }

    /* ------------------------------ tickets ------------------------------ */

    /// `adminIssueTicket($ip, $ttl, $via)`.
    pub fn issue_ticket(&self, ip: &str, ttl: i64, via: &str) -> String {
        if self.sign_key.is_empty() || ip.is_empty() {
            return String::new();
        }
        let payload = json!({"v": 1, "ip": ip, "net": NETWORK, "cred": credential_digest(), "via": via, "exp": now() + 60.max(SESSION_TTL.min(ttl)), "nonce": random_hex(12)});
        let encoded = b64url(json_slashes(&payload).as_bytes());
        let sig = hmac_hex(&self.sign_key, encoded.as_bytes());
        format!("{encoded}.{sig}")
    }

    /// `adminTicketPayload($ticket, $ip)`.
    pub fn ticket_payload(&self, ticket: &str, ip: &str) -> Option<Value> {
        if ticket.is_empty() || ip.is_empty() || !ticket.contains('.') || self.sign_key.is_empty() {
            return None;
        }
        let (encoded, sig) = ticket.split_once('.')?;
        if encoded.is_empty() || sig.len() != 64 || !sig.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
            return None;
        }
        if !hash_equals(&hmac_hex(&self.sign_key, encoded.as_bytes()), sig) {
            return None;
        }
        let raw = b64url_decode(encoded);
        if raw.is_empty() {
            return None;
        }
        let payload = phpjson::decode(&raw).ok().flatten().filter(phpjson::is_array)?;
        let s = |k: &str| phpjson::strval(phpjson::get(&payload, k)).unwrap_or_else(|_| "\u{0}".into());
        let int = |k: &str| phpjson::get(&payload, k).map(php_intval).unwrap_or(0);
        (int("v") == 1 && int("exp") > now() && hash_equals(ip, &s("ip")) && hash_equals(NETWORK, &s("net")) && hash_equals(&credential_digest(), &s("cred"))).then_some(payload)
    }

    pub fn ticket_from_request(ctx: &Ctx) -> String {
        super::env::php_trim(ctx.cookie("__Host-hashcod_admin_ticket").unwrap_or("")).to_string()
    }

    /// `adminSetTicketCookie($ticket, $ttl)`.
    pub fn set_ticket_cookie(&self, ctx: &mut Ctx, ticket: &str, ttl: i64) {
        let name = "__Host-hashcod_admin_ticket";
        if ticket.is_empty() {
            set_cookie(&mut ctx.out, name, "", now() - 3600, self.secure);
            return;
        }
        set_cookie(&mut ctx.out, name, ticket, now() + 60.max(SESSION_TTL.min(ttl)), self.secure);
    }

    /// `adminViaAccepted($via)`.
    pub fn via_accepted(&mut self, via: &str) -> bool {
        !self.dual_armed() || via == "dual"
    }

    fn payload_via(p: &Value) -> String {
        match phpjson::get(p, "via") {
            None => "codekey".into(),
            v => phpjson::strval(v).unwrap_or_default(),
        }
    }

    /// `adminCredentialAuthorized()`.
    pub fn credential_authorized(&mut self, ctx: &mut Ctx) -> bool {
        let ip = self.ip.clone();
        if !ip_allowed(&ip, false) {
            return false;
        }
        let ticket = Self::ticket_from_request(ctx);
        if !ticket.is_empty() {
            if let Some(p) = self.ticket_payload(&ticket, &ip) {
                let via = Self::payload_via(&p);
                if self.via_accepted(&via) {
                    return true;
                }
            }
        }
        let digest = credential_digest();
        let (until, network, cred, sip, via) = match self.session(ctx) {
            Some(s) => (s.int("admin_until"), s.string("admin_network", ""), s.string("admin_credential", ""), s.string("admin_ip", &ip), s.string("admin_via", "codekey")),
            None => return false,
        };
        until > now() && network == NETWORK && hash_equals(&digest, &cred) && hash_equals(&sip, &ip) && self.via_accepted(&via)
    }

    /// `adminAuthorized()`.
    pub fn authorized(&mut self, ctx: &mut Ctx) -> bool {
        if !ip_allowed(&self.ip, false) || !same_origin(ctx, false) {
            return false;
        }
        self.credential_authorized(ctx)
    }

    /// `adminCurrentVia()`.
    pub fn current_via(&mut self, ctx: &mut Ctx) -> String {
        let ip = self.ip.clone();
        if !ip_allowed(&ip, false) {
            return String::new();
        }
        if let Some(p) = self.ticket_payload(&Self::ticket_from_request(ctx), &ip) {
            return Self::payload_via(&p);
        }
        match self.session(ctx) {
            Some(s) if s.int("admin_until") > now() && hash_equals(&s.string("admin_ip", &ip), &ip) => s.string("admin_via", "codekey"),
            _ => String::new(),
        }
    }

    /* ------------------------------ passkey storage ------------------------------ */

    fn db(&mut self) -> &Connection {
        if !self.db_ready {
            self.db_ready = true;
            let _ = self.db.execute_batch("CREATE TABLE IF NOT EXISTS admin_passkeys (id TEXT PRIMARY KEY, public_key_pem TEXT NOT NULL, sign_count BIGINT NOT NULL DEFAULT 0, label TEXT NOT NULL, created_at BIGINT NOT NULL, last_used_at BIGINT NOT NULL DEFAULT 0)");
            let _ = self.db.execute_batch("CREATE TABLE IF NOT EXISTS admin_nonces (nonce TEXT PRIMARY KEY, expires_at BIGINT NOT NULL)");
            let _ = self.db.execute_batch("CREATE TABLE IF NOT EXISTS admin_audit (seq BIGINT PRIMARY KEY, at BIGINT NOT NULL, event TEXT NOT NULL, data TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL, mac TEXT NOT NULL)");
        }
        &self.db
    }

    /// `adminPasskeyAll()`.
    pub fn passkeys(&mut self) -> Vec<Passkey> {
        let db = self.db();
        let Ok(mut st) = db.prepare("SELECT id, public_key_pem, sign_count, label, created_at, last_used_at FROM admin_passkeys ORDER BY created_at") else { return Vec::new() };
        let rows = st.query_map([], |r| {
            Ok(Passkey {
                id: text(r.get_ref(0)?),
                pem: text(r.get_ref(1)?),
                sign_count: int(r.get_ref(2)?),
                label: text(r.get_ref(3)?),
                created_at: int(r.get_ref(4)?),
                last_used_at: int(r.get_ref(5)?),
            })
        });
        match rows {
            Ok(it) => it.flatten().collect(),
            Err(_) => Vec::new(),
        }
    }

    pub fn dual_disabled(&self) -> bool {
        self.dual_disabled
    }

    /// `adminDualArmed()` (remembered for the request, as PHP's `static`).
    pub fn dual_armed(&mut self) -> bool {
        if let Some(d) = self.dual {
            return d;
        }
        if self.dual_disabled {
            self.dual = Some(false);
            return false;
        }
        let armed = !self.passkeys().is_empty();
        let file = self.app.join("data_storage/security/admin-dual.json");
        let old = std::fs::read(&file).ok().and_then(|raw| phpjson::decode(&raw).ok().flatten());
        let same = old.as_ref().filter(|o| phpjson::is_array(o)).and_then(|o| phpjson::get(o, "armed")) == Some(&Value::Bool(armed));
        if !same {
            if let Some(parent) = file.parent() {
                if !parent.is_dir() {
                    use std::os::unix::fs::DirBuilderExt;
                    let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(parent);
                }
            }
            let _ = super::constancia_db::put_locked(&file, format!("{{\"armed\":{armed},\"at\":{}}}", now()).as_bytes());
        }
        self.dual = Some(armed);
        armed
    }

    /// `adminNonceClaim($nonce, $ttl)`.
    pub fn nonce_claim(&mut self, nonce: &str, ttl: i64) -> bool {
        let t = now();
        let db = self.db();
        if db.execute("DELETE FROM admin_nonces WHERE expires_at < ?1", [t]).is_err() {
            return false;
        }
        db.execute("INSERT INTO admin_nonces (nonce, expires_at) VALUES (?1, ?2)", rusqlite::params![sha256_hex(nonce.as_bytes()), t + ttl + 60]).is_ok()
    }

    /* ------------------------------ signed tokens ------------------------------ */

    /// `adminPasskeyKey($purpose)`.
    pub fn passkey_key(&self, purpose: &str) -> Vec<u8> {
        if self.sign_key.is_empty() {
            return Vec::new();
        }
        hmac_raw(&self.sign_key, format!("hashcod|admin-passkey|{purpose}|v1").as_bytes())
    }

    /// `adminPasskeySeal($purpose, $payload)`.
    pub fn seal(&self, purpose: &str, payload: &Value) -> String {
        let key = self.passkey_key(purpose);
        if key.is_empty() {
            return String::new();
        }
        let encoded = b64url(json_slashes(payload).as_bytes());
        let sig = hmac_hex(&key, encoded.as_bytes());
        format!("{encoded}.{sig}")
    }

    /// `adminPasskeyOpen($purpose, $token)`.
    pub fn open(&self, purpose: &str, token: &str) -> Option<Value> {
        let key = self.passkey_key(purpose);
        if key.is_empty() || token.len() > 2048 || token.matches('.').count() != 1 {
            return None;
        }
        let (encoded, sig) = token.split_once('.')?;
        if !hash_equals(&hmac_hex(&key, encoded.as_bytes()), sig) {
            return None;
        }
        let data = phpjson::decode(&b64url_decode(encoded)).ok().flatten().filter(phpjson::is_array)?;
        (phpjson::get(&data, "exp").map(php_intval).unwrap_or(0) >= now()).then_some(data)
    }

    /* ------------------------------ the half cookie ------------------------------ */

    pub fn half_issue(&self, ctx: &mut Ctx, ip: &str) {
        let token = self.seal("half", &json!({"ip": ip, "exp": now() + PASSKEY_HALF_TTL, "n": random_hex(12)}));
        set_cookie(&mut ctx.out, "__Host-hashcod_admin_half", &token, now() + PASSKEY_HALF_TTL, self.secure);
    }

    pub fn half_clear(&self, ctx: &mut Ctx) {
        set_cookie(&mut ctx.out, "__Host-hashcod_admin_half", "", now() - 3600, self.secure);
    }

    pub fn half_valid(&self, ctx: &Ctx, ip: &str) -> bool {
        let data = self.open("half", ctx.cookie("__Host-hashcod_admin_half").unwrap_or(""));
        data.is_some_and(|d| !ip.is_empty() && hash_equals(ip, &phpjson::strval(phpjson::get(&d, "ip")).unwrap_or_default()))
    }

    /* ------------------------------ audit ------------------------------ */

    fn audit_hash(prev: &str, seq: i64, at: i64, event: &str, data: &str) -> String {
        sha256_hex(format!("{prev}|{seq}|{at}|{event}|{data}").as_bytes())
    }

    /// `adminAuditAppend($event, $data)`.
    pub fn audit(&mut self, event: &str, data: Vec<(&str, Value)>) {
        let mut map = Map::new();
        for (k, v) in data {
            map.insert(k.to_string(), v);
        }
        map.entry("admin").or_insert_with(|| Value::String(sha256_hex(format!("admin-audit|{}", self.ip).as_bytes())[..16].to_string()));
        let json = String::from_utf8(phpjson::encode(&Value::Object(map), phpjson::UNICODE_SLASHES)).unwrap_or_default();
        let mac_key = self.passkey_key("audit");
        let db = self.db();
        for _ in 0..4 {
            let last: Option<(i64, String)> = db.query_row("SELECT seq, hash FROM admin_audit ORDER BY seq DESC LIMIT 1", [], |r| Ok((int(r.get_ref(0)?), text(r.get_ref(1)?)))).ok();
            let seq = last.as_ref().map(|l| l.0 + 1).unwrap_or(1);
            let prev = last.map(|l| l.1).unwrap_or_else(|| "0".repeat(64));
            let at = now();
            let hash = Self::audit_hash(&prev, seq, at, event, &json);
            let mac = hmac_hex(&mac_key, hash.as_bytes());
            if db.execute("INSERT INTO admin_audit (seq, at, event, data, prev, hash, mac) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)", rusqlite::params![seq, at, event, json, prev, hash, mac]).is_ok() {
                return;
            }
        }
    }

    /// `adminAuditVerify()`.
    pub fn audit_verify(&mut self) -> Value {
        let mac_key = self.passkey_key("audit");
        let db = self.db();
        let rows: Vec<(i64, i64, String, String, String, String, String)> = match db.prepare("SELECT seq, at, event, data, prev, hash, mac FROM admin_audit ORDER BY seq") {
            Ok(mut st) => st
                .query_map([], |r| Ok((int(r.get_ref(0)?), int(r.get_ref(1)?), text(r.get_ref(2)?), text(r.get_ref(3)?), text(r.get_ref(4)?), text(r.get_ref(5)?), text(r.get_ref(6)?))))
                .map(|it| it.flatten().collect())
                .unwrap_or_default(),
            Err(_) => Vec::new(),
        };
        let mut prev = "0".repeat(64);
        let mut expected = 1;
        for (seq, at, event, data, p, hash, mac) in &rows {
            let h = Self::audit_hash(&prev, *seq, *at, event, data);
            if *seq != expected || !hash_equals(&prev, p) || !hash_equals(&h, hash) || !hash_equals(&hmac_hex(&mac_key, h.as_bytes()), mac) {
                return json!({"ok": false, "count": rows.len(), "brokenAt": seq, "head": prev});
            }
            prev = h;
            expected += 1;
        }
        json!({"ok": true, "count": rows.len(), "brokenAt": null, "head": prev})
    }

    /// `adminAuditTail($limit)`.
    pub fn audit_tail(&mut self, limit: i64) -> Value {
        let db = self.db();
        let sql = format!("SELECT seq, at, event, data, hash FROM admin_audit ORDER BY seq DESC LIMIT {}", limit.clamp(1, 200));
        let rows: Vec<Value> = match db.prepare(&sql) {
            Ok(mut st) => st
                .query_map([], |r| {
                    let data = text(r.get_ref(3)?);
                    let decoded = phpjson::decode(data.as_bytes()).ok().flatten().filter(|v| !phpjson::empty(Some(v))).unwrap_or_else(|| json!([]));
                    let hash = text(r.get_ref(4)?);
                    let ev = match r.get_ref(2)? {
                        rusqlite::types::ValueRef::Null => Value::Null,
                        v => Value::String(text(v)),
                    };
                    Ok(json!({"seq": int(r.get_ref(0)?), "at": int(r.get_ref(1)?), "event": ev, "data": decoded, "hash": hash.chars().take(16).collect::<String>()}))
                })
                .map(|it| it.flatten().collect())
                .unwrap_or_default(),
            Err(_) => Vec::new(),
        };
        Value::Array(rows)
    }

    /* ------------------------------ the administrator key (ML-DSA-87) ------------------------------ */

    pub fn key_available(&self) -> bool {
        !self.key_pub.is_empty() && !self.sign_key.is_empty()
    }

    fn key_token(&self, payload: &Value) -> String {
        if self.sign_key.is_empty() {
            return String::new();
        }
        let encoded = b64url(json_slashes(payload).as_bytes());
        format!("{encoded}.{}", hmac_hex(&self.sign_key, encoded.as_bytes()))
    }

    fn key_open_token(&self, token: &str) -> Option<Value> {
        if self.sign_key.is_empty() || token.len() > 1024 || token.matches('.').count() != 1 {
            return None;
        }
        let (encoded, sig) = token.split_once('.')?;
        if !hash_equals(&hmac_hex(&self.sign_key, encoded.as_bytes()), sig) {
            return None;
        }
        let data = phpjson::decode(&b64url_decode(encoded)).ok().flatten().filter(phpjson::is_array)?;
        (phpjson::get(&data, "k").and_then(Value::as_str) == Some("admkey") && phpjson::get(&data, "exp").map(php_intval).unwrap_or(0) >= now()).then_some(data)
    }

    /// `adminKeyIssueChallenge($ip)`.
    pub fn key_issue_challenge(&self, ip: &str) -> Map<String, Value> {
        let nonce = random_hex(16);
        let exp = now() + KEY_CHALLENGE_TTL;
        let mut m = Map::new();
        m.insert("message".into(), Value::String(format!("HASHCOD-ADMIN-V1|{ip}|{nonce}|{exp}")));
        m.insert("token".into(), Value::String(self.key_token(&json!({"k": "admkey", "ip": ip, "n": nonce, "exp": exp}))));
        m.insert("expiresIn".into(), json!(KEY_CHALLENGE_TTL));
        m
    }

    /// `adminKeyClaimNonce($nonce)` (no Redis: `prepare` hands that case to PHP).
    fn key_claim_nonce(&self, nonce: &str) -> bool {
        let dir = self.app.join("data_storage/security/admin-key-nonces");
        if !dir.is_dir() {
            use std::os::unix::fs::DirBuilderExt;
            if std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir).is_err() && !dir.is_dir() {
                return false;
            }
        }
        if let Ok(entries) = std::fs::read_dir(&dir) {
            let limit = now() - 600;
            for e in entries.flatten() {
                if !e.file_name().to_string_lossy().ends_with(".used") {
                    continue;
                }
                let mtime = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0);
                if mtime < limit {
                    let _ = std::fs::remove_file(e.path());
                }
            }
        }
        std::fs::OpenOptions::new().write(true).create_new(true).open(dir.join(format!("{}.used", sha256_hex(nonce.as_bytes())))).is_ok()
    }

    /// `adminKeyCheck($token, $signature, $ip)` up to the signature check: the verifier's arguments, or the reason.
    pub fn key_check_start(&self, token: &str, signature: &str, ip: &str) -> Result<KeyVerify, &'static str> {
        let Some(data) = self.key_open_token(token) else { return Err("challenge") };
        if !hash_equals(ip, &phpjson::strval(phpjson::get(&data, "ip")).unwrap_or_default()) {
            return Err("challenge");
        }
        let sig: String = signature.chars().filter(|c| !matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0B' | '\x0C')).collect();
        match super::env::php_base64_decode_strict(sig.as_bytes()) {
            Some(raw) if raw.len() == KEY_SIGNATURE_BYTES => {}
            _ => return Err("signature"),
        }
        if self.key_pub.is_empty() {
            return Err("unconfigured");
        }
        let n = phpjson::strval(phpjson::get(&data, "n")).unwrap_or_default();
        if !self.key_claim_nonce(&n) {
            return Err("replay");
        }
        let exp = phpjson::get(&data, "exp").map(php_intval).unwrap_or(0);
        Ok(KeyVerify { app: self.app.clone(), public_key: self.key_pub.clone(), message: format!("HASHCOD-ADMIN-V1|{ip}|{n}|{exp}"), signature: sig })
    }

    fn lock_file(&self, ip: &str) -> PathBuf {
        self.app.join(format!("data_storage/security/admin-key-{}.json", &sha256_hex(ip.as_bytes())[..24]))
    }

    fn misses(&self, ip: &str) -> Option<Vec<Value>> {
        let raw = std::fs::read(self.lock_file(ip)).ok()?;
        let data = phpjson::decode(&raw).ok().flatten()?;
        if !phpjson::is_array(&data) {
            return None;
        }
        let limit = now() - 900;
        let miss: Vec<Value> = match phpjson::get(&data, "miss") {
            None => Vec::new(),
            Some(v) if phpjson::is_array(v) => phpjson::values(v).into_iter().cloned().collect(),
            Some(v) => vec![v.clone()],
        };
        Some(miss.into_iter().filter(|t| t.as_i64().is_some_and(|t| t > limit) && t.is_i64()).collect())
    }

    /// `adminKeyLocked($ip)`.
    pub fn key_locked(&self, ip: &str) -> bool {
        self.misses(ip).is_some_and(|m| m.len() >= 5)
    }

    /// `adminKeyRecord($ip, $ok)`.
    pub fn key_record(&self, ip: &str, ok: bool) {
        let file = self.lock_file(ip);
        if ok {
            let _ = std::fs::remove_file(&file);
            return;
        }
        if let Some(dir) = file.parent() {
            if !dir.is_dir() {
                use std::os::unix::fs::DirBuilderExt;
                let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir);
            }
        }
        let mut miss = self.misses(ip).unwrap_or_default();
        miss.push(json!(now()));
        let _ = super::constancia_db::put_locked(&file, &phpjson::encode(&json!({"miss": miss}), phpjson::DEFAULT));
    }

    /* ------------------------------ grants and action proofs ------------------------------ */

    /// `adminGrantBinding()`.
    pub fn grant_binding(&mut self, ctx: &mut Ctx) -> String {
        let ticket = Self::ticket_from_request(ctx);
        if !ticket.is_empty() {
            return sha256_hex(format!("grant|ticket|{ticket}").as_bytes());
        }
        let id = self.session_id(ctx);
        if id.is_empty() { String::new() } else { sha256_hex(format!("grant|session|{id}").as_bytes()) }
    }

    /// `adminGrantIssue($action, $ip)`.
    pub fn grant_issue(&mut self, ctx: &mut Ctx, action: &str, ip: &str) -> Option<i64> {
        let bind = self.grant_binding(ctx);
        if !GRANT_ACTIONS.contains(&action) || bind.is_empty() || ip.is_empty() {
            return None;
        }
        let exp = now() + SESSION_TTL;
        let token = self.seal("grant", &json!({"a": action, "ip": ip, "s": bind, "exp": exp}));
        if token.is_empty() {
            return None;
        }
        set_cookie(&mut ctx.out, &grant_cookie_name(action), &token, exp, self.secure);
        self.audit("action-grant", vec![("action", json!(action)), ("until", json!(exp))]);
        Some(exp)
    }

    /// `adminGrantUntil($action)`.
    pub fn grant_until(&mut self, ctx: &mut Ctx, action: &str) -> Option<i64> {
        if !GRANT_ACTIONS.contains(&action) {
            return None;
        }
        let data = self.open("grant", ctx.cookie(&grant_cookie_name(action)).unwrap_or(""))?;
        let ip = self.ip.clone();
        let bind = self.grant_binding(ctx);
        let s = |k: &str| phpjson::strval(phpjson::get(&data, k)).unwrap_or_default();
        (!bind.is_empty() && hash_equals(action, &s("a")) && hash_equals(&ip, &s("ip")) && hash_equals(&bind, &s("s"))).then(|| phpjson::get(&data, "exp").map(php_intval).unwrap_or(0))
    }

    /// `adminRequireAction($action, $target)`: `Err` with the 428 answer.
    pub fn require_action(&mut self, ctx: &mut Ctx, action: &str, target: Option<&Value>) -> Result<(), Reply> {
        if !self.dual_armed() {
            return Ok(());
        }
        let target = action_target(target);
        let short = sha256_hex(target.as_bytes())[..16].to_string();
        if !target.is_empty() && self.grant_until(ctx, action).is_some() {
            self.audit("action-granted", vec![("action", json!(action)), ("target", json!(short))]);
            return Ok(());
        }
        let ip = self.ip.clone();
        let header = security::php_server_var(ctx, "HTTP_X_HASHCOD_ADMIN_ACTION").unwrap_or_default();
        let data = self.open("action", &header);
        let ok = match &data {
            Some(d) => {
                let s = |k: &str| phpjson::strval(phpjson::get(d, k)).unwrap_or_default();
                let n = phpjson::get(d, "n").and_then(Value::as_str).map(str::to_string);
                !target.is_empty() && hash_equals(action, &s("a")) && hash_equals(&target, &s("t")) && hash_equals(&ip, &s("ip")) && n.is_some_and(|n| self.nonce_claim(&format!("action|{n}"), ACTION_TTL))
            }
            None => false,
        };
        if !ok {
            self.audit("action-refused", vec![("action", json!(action)), ("target", json!(short))]);
            let r = admin_json(std::mem::take(&mut ctx.out), 428, &json!({"ok": false, "code": "action_proof_required", "action": action, "error": "Confirma esta acción con tu llave de hardware."}));
            return Err(r);
        }
        self.audit("action-proved", vec![("action", json!(action)), ("target", json!(short))]);
        Ok(())
    }

    /// `adminActionToken($action, $target, $ip)`.
    pub fn action_token(&self, action: &str, target: &str, ip: &str) -> String {
        self.seal("action", &json!({"a": action, "t": target, "ip": ip, "exp": now() + ACTION_TTL, "n": random_hex(12)}))
    }

    /* ------------------------------ WebAuthn ------------------------------ */

    /// `adminPasskeyChallenge($purpose, $ip, $bind)`.
    pub fn passkey_challenge(&self, purpose: &str, ip: &str, bind: Value) -> Map<String, Value> {
        let mut nonce = [0u8; 32];
        getrandom::getrandom(&mut nonce).expect("system randomness");
        let n = hex(&nonce);
        let exp = now() + PASSKEY_CHALLENGE_TTL;
        let challenge = Sha256::digest(format!("HASHCOD-ADMIN-PASSKEY-V1|{purpose}|{}|{ip}|{n}|{exp}", json_slashes(&bind)).as_bytes());
        let mut m = Map::new();
        m.insert("challenge".into(), Value::String(b64url(&challenge)));
        m.insert("token".into(), Value::String(self.seal(&format!("chal-{purpose}"), &json!({"ip": ip, "n": n, "exp": exp, "b": bind}))));
        m.insert("rpId".into(), json!(RP));
        m.insert("expiresIn".into(), json!(PASSKEY_CHALLENGE_TTL));
        m
    }

    /// `adminPasskeyTakeChallenge($purpose, $token, $ip)`: (challenge bytes, bind).
    fn take_challenge(&mut self, purpose: &str, token: &str, ip: &str) -> Option<(Vec<u8>, Value)> {
        let data = self.open(&format!("chal-{purpose}"), token)?;
        if ip.is_empty() || !hash_equals(ip, &phpjson::strval(phpjson::get(&data, "ip")).unwrap_or_default()) {
            return None;
        }
        let n = phpjson::get(&data, "n").and_then(Value::as_str)?.to_string();
        let bind = phpjson::get(&data, "b").filter(|b| phpjson::is_array(b)).cloned().unwrap_or_else(|| json!([]));
        if !self.nonce_claim(&format!("chal|{purpose}|{n}"), PASSKEY_CHALLENGE_TTL) {
            return None;
        }
        let exp = phpjson::get(&data, "exp").map(php_intval).unwrap_or(0);
        let challenge = Sha256::digest(format!("HASHCOD-ADMIN-PASSKEY-V1|{purpose}|{}|{ip}|{n}|{exp}", json_slashes(&bind)).as_bytes()).to_vec();
        Some((challenge, bind))
    }

    /// `adminPasskeyRegister(...)`: '' or a reason.
    pub fn passkey_register(&mut self, token: &str, client_data: &[u8], attestation: &[u8], label: &str, ip: &str) -> String {
        let Some((challenge, _)) = self.take_challenge("register", token, ip) else { return "challenge".into() };
        if !client_data_ok(client_data, "webauthn.create", &challenge) {
            return "client".into();
        }
        if attestation.len() > 16384 {
            return "attestation".into();
        }
        let mut off = 0;
        let Ok(att) = cbor::decode(attestation, &mut off, 0) else { return "attestation".into() };
        let Some(auth) = att.index_str("authData").and_then(|a| a.index_str("bytes")).and_then(cbor::Item::as_str) else { return "attestation".into() };
        let Some(parsed) = auth_data(auth, true) else { return "authenticator".into() };
        let all = self.passkeys();
        if all.len() >= PASSKEY_MAX {
            return "limit".into();
        }
        let id = b64url(parsed.credential_id.as_deref().unwrap_or_default());
        if all.iter().any(|r| hash_equals(&r.id, &id)) {
            return "exists".into();
        }
        let mut label = clean_label(label);
        if label.is_empty() {
            label = format!("Llave {}", all.len() + 1);
        }
        let label40: String = label.chars().take(40).collect();
        let db = self.db();
        let _ = db.execute(
            "INSERT INTO admin_passkeys (id, public_key_pem, sign_count, label, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            rusqlite::params![id, parsed.pem.clone().unwrap_or_default(), parsed.sign_count, label40, now()],
        );
        self.audit("passkey-register", vec![("id", json!(id.chars().take(12).collect::<String>())), ("label", json!(label40))]);
        String::new()
    }

    /// `adminPasskeyAssert(...)`: Ok(bind) or Err(reason).
    #[allow(clippy::too_many_arguments)]
    pub fn passkey_assert(&mut self, purpose: &str, token: &str, credential_id: &str, client_data: &[u8], auth: &[u8], signature: &[u8], ip: &str) -> Result<Value, &'static str> {
        let Some((challenge, bind)) = self.take_challenge(purpose, token, ip) else { return Err("challenge") };
        if !client_data_ok(client_data, "webauthn.get", &challenge) {
            return Err("client");
        }
        let Some(parsed) = auth_data(auth, false) else { return Err("authenticator") };
        let mut row = None;
        for c in self.passkeys() {
            if hash_equals(&c.id, credential_id) {
                row = Some(c);
            }
        }
        let Some(row) = row else { return Err("unknown") };
        if signature.is_empty() || signature.len() > 256 {
            return Err("signature");
        }
        let mut signed = auth.to_vec();
        signed.extend_from_slice(&Sha256::digest(client_data));
        if !es256_verify(&row.pem, &signed, signature) {
            return Err("signature");
        }
        if (row.sign_count > 0 || parsed.sign_count > 0) && parsed.sign_count <= row.sign_count {
            return Err("counter");
        }
        let db = self.db();
        let _ = db.execute("UPDATE admin_passkeys SET sign_count = ?1, last_used_at = ?2 WHERE id = ?3", rusqlite::params![parsed.sign_count, now(), row.id]);
        Ok(bind)
    }

    pub fn delete_passkey(&mut self, id: &str) -> usize {
        self.db().execute("DELETE FROM admin_passkeys WHERE id = ?1", [id]).unwrap_or(0)
    }

    /// `adminGrantAccess($via)`: opens the session and the ticket; the 200 answer.
    pub fn grant_access(&mut self, ctx: &mut Ctx, via: &str) -> Reply {
        let ip = self.ip.clone();
        if let Some(mut s) = self.session.take() {
            s.regenerate(&mut ctx.out);
            s.set("admin_until", PVal::Int(now() + SESSION_TTL));
            s.set("admin_via", PVal::Str(via.as_bytes().to_vec()));
            s.set("admin_ip", PVal::Str(ip.as_bytes().to_vec()));
            s.set("admin_network", PVal::Str(NETWORK.as_bytes().to_vec()));
            s.set("admin_credential", PVal::Str(credential_digest().into_bytes()));
            self.session = Some(s);
        }
        let ticket = self.issue_ticket(&ip, SESSION_TTL, via);
        if !ticket.is_empty() {
            self.set_ticket_cookie(ctx, &ticket, SESSION_TTL);
        }
        self.half_clear(ctx);
        self.audit("entry", vec![("via", json!(via))]);
        if let Some(s) = self.session.take() {
            s.close();
        }
        let dual = self.dual_armed();
        admin_json(
            std::mem::take(&mut ctx.out),
            200,
            &json!({"ok": true, "authenticated": true, "expiresIn": SESSION_TTL, "via": via, "dual": dual, "authMode": if ticket.is_empty() { "codekey-jupyter-session" } else { "codekey-jupyter-ticket" }}),
        )
    }

    pub fn session_cookie_present(&self) -> bool {
        !self.session_cookie.is_empty()
    }
}

pub fn grant_cookie_name(action: &str) -> String {
    format!("__Host-hashcod_admin_grant_{}", action.replace('-', "_"))
}

/// `adminActionTarget($target)`.
pub fn action_target(t: Option<&Value>) -> String {
    match t {
        Some(Value::String(s)) if (1..=128).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._:@-".contains(&b)) => s.clone(),
        _ => String::new(),
    }
}

fn text(v: rusqlite::types::ValueRef<'_>) -> String {
    use rusqlite::types::ValueRef;
    match v {
        ValueRef::Null => String::new(),
        ValueRef::Integer(i) => i.to_string(),
        ValueRef::Real(f) => super::constancia::php_float_str(f),
        ValueRef::Text(t) | ValueRef::Blob(t) => String::from_utf8_lossy(t).into_owned(),
    }
}

fn int(v: rusqlite::types::ValueRef<'_>) -> i64 {
    use rusqlite::types::ValueRef;
    match v {
        ValueRef::Integer(i) => i,
        ValueRef::Real(f) => f as i64,
        ValueRef::Text(t) => super::router_steps::php_intval_str(&String::from_utf8_lossy(t)),
        _ => 0,
    }
}

/// What the label rule `preg_replace('/[^\p{L}\p{N} ._-]+/u', '', $label)` does to one character: `Some(true)` kept,
/// `Some(false)` removed, `None` for a character whose Unicode category is not reproduced here (beyond Latin).
fn label_keep(c: char) -> Option<bool> {
    let u = c as u32;
    Some(match u {
        0..=0x7F => c.is_ascii_alphanumeric() || matches!(c, ' ' | '.' | '_' | '-'),
        0xAA | 0xB2 | 0xB3 | 0xB5 | 0xB9 | 0xBA | 0xBC..=0xBE | 0xC0..=0xD6 | 0xD8..=0xF6 | 0xF8..=0x24F => true,
        0x80..=0xFF => false,
        _ => return None,
    })
}

/// Whether `clean_label` reproduces PHP for this label (decided before anything is written).
pub fn label_supported(label: &str) -> bool {
    label.chars().all(|c| label_keep(c).is_some())
}

fn clean_label(label: &str) -> String {
    let kept: String = label.chars().filter(|&c| label_keep(c) == Some(true)).collect();
    kept.trim_matches([' ', '\t', '\n', '\r', '\0', '\x0B']).to_string()
}

/// `adminPasskeyClientData($raw, $type, $challenge)` is not null.
fn client_data_ok(raw: &[u8], kind: &str, challenge: &[u8]) -> bool {
    if raw.is_empty() || raw.len() > 4096 {
        return false;
    }
    let Some(d) = phpjson::decode(raw).ok().flatten().filter(phpjson::is_array) else { return false };
    let s = |k: &str| phpjson::get(&d, k).and_then(Value::as_str).map(str::to_string);
    if s("type").as_deref() != Some(kind) {
        return false;
    }
    let Some(ch) = s("challenge") else { return false };
    if !hash_equals(&b64url(challenge), &ch) {
        return false;
    }
    let Some(origin) = s("origin") else { return false };
    if !hash_equals(ORIGIN, &origin) {
        return false;
    }
    phpjson::get(&d, "crossOrigin") != Some(&Value::Bool(true))
}

pub struct AuthData {
    pub sign_count: i64,
    pub credential_id: Option<Vec<u8>>,
    pub pem: Option<String>,
}

/// `adminPasskeyAuthData($authData, $expectCredential)`.
fn auth_data(a: &[u8], expect_credential: bool) -> Option<AuthData> {
    if a.len() < 37 || a.len() > 4096 {
        return None;
    }
    if Sha256::digest(RP.as_bytes()).as_slice() != &a[..32] {
        return None;
    }
    let flags = a[32];
    if flags & 0x01 == 0 || flags & 0x04 == 0 {
        return None;
    }
    let sign_count = u32::from_be_bytes([a[33], a[34], a[35], a[36]]) as i64;
    if !expect_credential {
        return Some(AuthData { sign_count, credential_id: None, pem: None });
    }
    if flags & 0x40 == 0 || a.len() < 55 {
        return None;
    }
    let id_len = u16::from_be_bytes([a[53], a[54]]) as usize;
    if !(16..=1023).contains(&id_len) || a.len() < 55 + id_len {
        return None;
    }
    let id = a[55..55 + id_len].to_vec();
    let mut off = 55 + id_len;
    let cose = cbor::decode(a, &mut off, 0).ok()?;
    if !cose.is_array() {
        return None;
    }
    let pem = cose_es256_to_pem(&cose)?;
    Some(AuthData { sign_count, credential_id: Some(id), pem: Some(pem) })
}

const SPKI_P256: &[u8] = &[0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00];

/// `adminCoseEs256ToPem($cose)`: OpenSSL's point check is ring's ECDH public-key validation (coordinates below p, point
/// on the curve).
fn cose_es256_to_pem(cose: &cbor::Item) -> Option<String> {
    if cose.index_int(1).and_then(cbor::Item::as_int) != Some(2) || cose.index_int(3).and_then(cbor::Item::as_int) != Some(-7) || cose.index_int(-1).and_then(cbor::Item::as_int) != Some(1) {
        return None;
    }
    let x = cose.index_int(-2).and_then(|v| v.index_str("bytes")).and_then(cbor::Item::as_str)?;
    let y = cose.index_int(-3).and_then(|v| v.index_str("bytes")).and_then(cbor::Item::as_str)?;
    if x.len() != 32 || y.len() != 32 {
        return None;
    }
    let mut point = vec![0x04];
    point.extend_from_slice(x);
    point.extend_from_slice(y);
    if !p256_point_valid(&point) {
        return None;
    }
    let mut der = SPKI_P256.to_vec();
    der.extend_from_slice(&point);
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&der);
    let mut pem = String::from("-----BEGIN PUBLIC KEY-----\n");
    for chunk in b64.as_bytes().chunks(64) {
        pem.push_str(std::str::from_utf8(chunk).unwrap_or(""));
        pem.push('\n');
    }
    pem.push_str("-----END PUBLIC KEY-----\n");
    Some(pem)
}

fn p256_point_valid(point: &[u8]) -> bool {
    use ring::agreement;
    let rng = ring::rand::SystemRandom::new();
    let Ok(mine) = agreement::EphemeralPrivateKey::generate(&agreement::ECDH_P256, &rng) else { return false };
    agreement::agree_ephemeral(mine, &agreement::UnparsedPublicKey::new(&agreement::ECDH_P256, point), |_| ()).is_ok()
}

/// `openssl_verify($data, $sig, $pem, OPENSSL_ALGO_SHA256) === 1` for the PEMs this module stores.
fn es256_verify(pem: &str, data: &[u8], sig: &[u8]) -> bool {
    let body: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
    let Some(der) = super::env::php_base64_decode_strict(body.as_bytes()) else { return false };
    let Some(point) = der.strip_prefix(SPKI_P256) else { return false };
    if point.len() != 65 {
        return false;
    }
    ring::signature::UnparsedPublicKey::new(&ring::signature::ECDSA_P256_SHA256_ASN1, point).verify(data, sig).is_ok()
}

/* ---------------------------------------------------------------- the CodeKey notebook ---------------------------------------------------------------- */

/// `adminCodeKeyFilenameAllowed($filename)`.
fn codekey_filename_allowed(name: &str) -> bool {
    if hash_equals(CODEKEY_FILENAME, name) {
        return true;
    }
    let stem = &CODEKEY_FILENAME[..CODEKEY_FILENAME.len() - 6];
    let Some(rest) = name.strip_prefix(stem) else { return false };
    let Some(rest) = rest.strip_suffix(".ipynb") else { return false };
    // `\s*\(\d+\)` then `$`: PHP's `$` also matches before a final "\n" (handled by the caller rejecting "\n").
    let rest = rest.trim_start_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']);
    let Some(inner) = rest.strip_prefix('(').and_then(|r| r.strip_suffix(')')) else { return false };
    !inner.is_empty() && inner.bytes().all(|b| b.is_ascii_digit())
}

/// `adminVerifyCodeKeyNotebook($filename, $rawNotebook)`; `Err` where PHP's reading may differ (decided up front).
pub fn verify_codekey(filename: &str, raw: &str) -> Result<bool, ()> {
    if filename.ends_with('\n') {
        return Err(()); // the pattern's `$` would also match before a final newline
    }
    if !codekey_filename_allowed(filename) {
        return Ok(false);
    }
    if raw.is_empty() || raw.len() > 131072 {
        return Ok(false);
    }
    let nb = match phpjson::decode(raw.as_bytes()) {
        Err(_) => return Err(()),
        Ok(None) => return Ok(false),
        Ok(Some(v)) => v,
    };
    if depth(&nb) > 64 {
        return Ok(false); // json_decode(..., 64, JSON_THROW_ON_ERROR) throws
    }
    if !phpjson::is_array(&nb) || phpjson::get(&nb, "nbformat") != Some(&json!(4)) || phpjson::get(&nb, "nbformat_minor") != Some(&json!(5)) {
        return Ok(false);
    }
    let meta = phpjson::get(&nb, "metadata").and_then(|m| phpjson::get(m, "hashcod"));
    let Some(meta) = meta.filter(|m| phpjson::is_array(m)) else { return Ok(false) };
    let s = |k: &str| phpjson::get(meta, k).and_then(Value::as_str).unwrap_or("").to_string();
    let sv = |k: &str| phpjson::strval(phpjson::get(meta, k)).map_err(|_| ());
    if s("format") != CODEKEY_FORMAT || s("fingerprint_scheme") != CODEKEY_SCHEME || s("access") != "ADMIN" || s("scope") != "PRIVATE" || sv("version")? != "1"
        || !hash_equals(CODEKEY_FINGERPRINT, &sv("codekey_fingerprint")?) || !hash_equals(JUPYTER_FINGERPRINT, &sv("jupyter_fingerprint")?) || !hash_equals(COMBINED_FINGERPRINT, &sv("combined_fingerprint")?)
    {
        return Ok(false);
    }
    // The fingerprints are fixed: only the registered notebook's exact cell can match, so the rest of the check is
    // done by recomputing its three hashes.
    let cells = phpjson::get(&nb, "cells").map(|c| phpjson::values(c).into_iter().cloned().collect::<Vec<_>>()).unwrap_or_default();
    let key_cells: Vec<&Value> = cells
        .iter()
        .filter(|c| phpjson::is_array(c) && phpjson::get(c, "cell_type").and_then(Value::as_str) == Some("code") && phpjson::get(c, "metadata").and_then(|m| phpjson::get(m, "hashcod_codekey")) == Some(&Value::Bool(true)))
        .collect();
    if key_cells.len() != 1 {
        return Ok(false);
    }
    let Some(source) = phpjson::get(key_cells[0], "source").filter(|s| phpjson::is_array(s)) else { return Ok(false) };
    let lines = phpjson::values(source);
    if lines.is_empty() || lines.iter().any(|l| !l.is_string()) {
        return Ok(false);
    }
    let joined: String = lines.iter().map(|l| l.as_str().unwrap_or("")).collect();
    let normalized = super::env::php_trim(&joined.replace("\r\n", "\n").replace('\r', "\n")).to_string();
    let codekey = format!("CODEKEY1:{}", sha256_hex(normalized.as_bytes()));
    if !hash_equals(CODEKEY_FINGERPRINT, &codekey) {
        return Ok(false);
    }
    let canonical_source: Vec<Value> = normalized.split('\n').map(|l| Value::String(format!("{l}\n"))).collect();
    let canonical = json!({"cells": [{"cell_type": "code", "metadata": {"hashcod_codekey": true}, "source": canonical_source}], "nbformat": 4, "nbformat_minor": 5});
    let jupyter = format!("JUPYTER1:{}", sha256_hex(&phpjson::encode(&canonical, phpjson::UNICODE_SLASHES)));
    if !hash_equals(JUPYTER_FINGERPRINT, &jupyter) {
        return Ok(false);
    }
    let combined = format!("HASHCOD1:{}", sha256_hex(format!("{CODEKEY_SCHEME}|{codekey}|{jupyter}").as_bytes()));
    Ok(hash_equals(COMBINED_FINGERPRINT, &combined))
}

/// Nesting of arrays and objects, as PHP's parser counts it against its depth limit.
fn depth(v: &Value) -> usize {
    match v {
        Value::Array(a) => 1 + a.iter().map(depth).max().unwrap_or(0),
        Value::Object(m) => 1 + m.values().map(depth).max().unwrap_or(0),
        _ => 0,
    }
}

/* ---------------------------------------------------------------- CBOR (adminCborDecode) ---------------------------------------------------------------- */

pub mod cbor {
    /// A decoded item as the PHP array model holds it: byte strings are `['bytes' => s]`, lists and maps are arrays.
    #[derive(Debug, Clone, PartialEq)]
    pub enum Item {
        Int(i64),
        Str(Vec<u8>),
        Bool(bool),
        Null,
        Arr(Vec<(Key, Item)>),
    }

    #[derive(Debug, Clone, PartialEq)]
    pub enum Key {
        Int(i64),
        Str(Vec<u8>),
    }

    impl Item {
        pub fn is_array(&self) -> bool {
            matches!(self, Item::Arr(_))
        }
        pub fn as_int(&self) -> Option<i64> {
            match self {
                Item::Int(i) => Some(*i),
                _ => None,
            }
        }
        pub fn as_str(&self) -> Option<&[u8]> {
            match self {
                Item::Str(s) => Some(s),
                _ => None,
            }
        }
        fn get(&self, key: &Key) -> Option<&Item> {
            match self {
                Item::Arr(items) => items.iter().find(|(k, _)| k == key).map(|(_, v)| v).filter(|v| !matches!(v, Item::Null)),
                _ => None,
            }
        }
        pub fn index_int(&self, k: i64) -> Option<&Item> {
            self.get(&Key::Int(k))
        }
        pub fn index_str(&self, k: &str) -> Option<&Item> {
            self.get(&php_key(k.as_bytes().to_vec()))
        }
    }

    /// PHP array key normalization: a decimal integer string becomes an int key.
    fn php_key(s: Vec<u8>) -> Key {
        if let Ok(t) = std::str::from_utf8(&s) {
            let digits = t.strip_prefix('-').unwrap_or(t);
            let canonical = !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) && (digits == "0" || !digits.starts_with('0')) && t != "-0";
            if canonical {
                if let Ok(i) = t.parse::<i64>() {
                    return Key::Int(i);
                }
            }
        }
        Key::Str(s)
    }

    fn put(items: &mut Vec<(Key, Item)>, k: Key, v: Item) {
        match items.iter_mut().find(|(x, _)| *x == k) {
            Some(slot) => slot.1 = v,
            None => items.push((k, v)),
        }
    }

    pub fn decode(data: &[u8], off: &mut usize, depth: u32) -> Result<Item, ()> {
        if depth > 8 || *off >= data.len() {
            return Err(());
        }
        let first = data[*off];
        *off += 1;
        let major = first >> 5;
        let info = first & 31;
        if major == 7 {
            return match info {
                20 => Ok(Item::Bool(false)),
                21 => Ok(Item::Bool(true)),
                22 => Ok(Item::Null),
                _ => Err(()),
            };
        }
        let value: u64 = if info < 24 {
            info as u64
        } else {
            let size = match info {
                24 => 1,
                25 => 2,
                26 => 4,
                27 => 8,
                _ => return Err(()),
            };
            if *off + size > data.len() {
                return Err(());
            }
            let mut v: u64 = 0;
            for _ in 0..size {
                v = (v << 8) | data[*off] as u64;
                *off += 1;
            }
            if v > i64::MAX as u64 {
                return Err(());
            }
            v
        };
        let value = value as i64;
        match major {
            0 => Ok(Item::Int(value)),
            1 => Ok(Item::Int(-1 - value)),
            2 | 3 => {
                if value > 65536 || *off + value as usize > data.len() {
                    return Err(());
                }
                let s = data[*off..*off + value as usize].to_vec();
                *off += value as usize;
                Ok(if major == 2 { Item::Arr(vec![(Key::Str(b"bytes".to_vec()), Item::Str(s))]) } else { Item::Str(s) })
            }
            4 => {
                if value > 64 {
                    return Err(());
                }
                let mut list = Vec::new();
                for i in 0..value {
                    list.push((Key::Int(i), decode(data, off, depth + 1)?));
                }
                Ok(Item::Arr(list))
            }
            5 => {
                if value > 64 {
                    return Err(());
                }
                let mut map = Vec::new();
                for _ in 0..value {
                    let k = decode(data, off, depth + 1)?;
                    let k = match k {
                        Item::Int(i) => Key::Int(i),
                        Item::Str(s) => php_key(s),
                        _ => return Err(()),
                    };
                    let v = decode(data, off, depth + 1)?;
                    put(&mut map, k, v);
                }
                Ok(Item::Arr(map))
            }
            _ => Err(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64url_round_trip() {
        assert_eq!(b64url(b"\xfb\xff"), "-_8");
        assert_eq!(b64url_decode("-_8"), b"\xfb\xff");
        assert_eq!(b64url_decode("!!"), b"");
    }

    #[test]
    fn cbor_like_php() {
        // {1: 2, 3: -7, -1: 1, -2: h'00..', "1": 5}
        let mut data = vec![0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x42, 0xaa, 0xbb, 0x61, b'1', 0x05];
        let mut off = 0;
        let v = cbor::decode(&data, &mut off, 0).unwrap();
        assert_eq!(v.index_int(1).and_then(cbor::Item::as_int), Some(5)); // "1" overwrote the int key 1
        assert_eq!(v.index_int(3).and_then(cbor::Item::as_int), Some(-7));
        assert_eq!(v.index_int(-2).and_then(|b| b.index_str("bytes")).and_then(cbor::Item::as_str), Some(&[0xaa, 0xbb][..]));
        data[0] = 0xbf; // indefinite length: refused
        let mut off = 0;
        assert!(cbor::decode(&data, &mut off, 0).is_err());
        let big = [0x1b, 0x80, 0, 0, 0, 0, 0, 0, 0];
        let mut off = 0;
        assert!(cbor::decode(&big, &mut off, 0).is_err());
    }

    #[test]
    fn filename_rule() {
        assert!(codekey_filename_allowed(CODEKEY_FILENAME));
        let stem = &CODEKEY_FILENAME[..CODEKEY_FILENAME.len() - 6];
        assert!(codekey_filename_allowed(&format!("{stem} (2).ipynb")));
        assert!(codekey_filename_allowed(&format!("{stem}(12).ipynb")));
        assert!(!codekey_filename_allowed(&format!("{stem} ().ipynb")));
        assert!(!codekey_filename_allowed("x.ipynb"));
    }

    #[test]
    fn point_validation() {
        // The P-256 generator is on the curve; a changed y is not.
        let gx = "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296";
        let gy = "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5";
        let mut p = vec![4u8];
        p.extend(super::super::constancia::unhex(gx).unwrap());
        p.extend(super::super::constancia::unhex(gy).unwrap());
        assert!(p256_point_valid(&p));
        p[64] ^= 1;
        assert!(!p256_point_valid(&p));
    }
}
