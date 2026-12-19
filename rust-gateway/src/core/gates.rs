//! What router.php (after railway-router.php) does before it reaches a route, and the period guards
//! (platform-period-lib.php), with the same order, answers and headers as PHP.
//!
//! - `router_prelude`: the project hosts, TRACE, the VPN gate (`vpn_gate`), the RaaS debt gate (`raas_debt_gate`), the
//!   Jupyter workspace guard (`jupyter_workspace_guard`), the sibling-origin 403 (`sibling_origin`), and then, depending
//!   on where router.php dispatches the path, the generic period guard, the ML-DSA permit check (`pqa_permit`) and the
//!   web security bootstrap (with its OPTIONS answer). `Go` means PHP would now run the route's own code, with `ctx.out`
//!   holding the headers sent so far.
//! - `platform_period_guard` (`platformPeriodGuard`), `platform_paid_guard` (`platformPaidGuard`) and what they use:
//!   `policy_consent_guard`, `period_active`, `period_expired`, `guest_active`, `pro_active`, `trial_active`,
//!   `tools_active`, `rental_active` (and `raas_debt::not_blocked`, `peak::guard`).
//!
//! `Step::Php` wherever PHP would read something Rust cannot (an outside lookup, the admin session, the account
//! service, a shared store) or for a path router.php serves itself before any of this (pages, webhooks, installers).

use std::path::Path;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::{auth, peak, raas_debt, security, vpn_gate, Ctx, Reply, Step};
use crate::step;
use crate::State;

/* ================================================================ PHP value helpers ================================================================ */

/// PHP `trim()` with its default characters.
pub fn php_trim(s: &str) -> &str {
    s.trim_matches(|c| matches!(c, ' ' | '\t' | '\n' | '\r' | '\0' | '\x0B'))
}

/// `hash('sha256', $data)`.
pub fn sha256_hex(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

/// `mkdir($dir, 0700, true)` when missing (errors ignored, like `@mkdir`).
pub fn mkdir_0700(dir: &Path) {
    if !dir.is_dir() {
        let mut b = std::fs::DirBuilder::new();
        b.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
        let _ = b.create(dir);
    }
}

/// `(bool)$v` for a decoded JSON value.
pub fn php_bool(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => !(s.is_empty() || s == "0"),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    }
}

/// `empty($a['k'])` (`None`: the key is missing).
pub fn php_empty(v: Option<&Value>) -> bool {
    v.map_or(true, |v| !php_bool(v))
}

/// The numeric prefix PHP reads from a string (leading whitespace, sign, digits, fraction, exponent), as text.
fn numeric_prefix(s: &str) -> &str {
    let t = s.trim_start_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']);
    let b = t.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let int_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let mut digits = i > int_start;
    if i < b.len() && b[i] == b'.' {
        let mut j = i + 1;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > i + 1 || digits {
            digits = true;
            i = j;
        }
    }
    if !digits {
        return "";
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let e = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > e {
            i = j;
        }
    }
    &t[..i]
}

/// `(float)$v` for a decoded JSON value.
pub fn php_floatval(v: &Value) -> f64 {
    match v {
        Value::Null => 0.0,
        Value::Bool(b) => *b as i64 as f64,
        Value::Number(n) => n.as_f64().unwrap_or(0.0),
        Value::String(s) => numeric_prefix(s).parse::<f64>().unwrap_or(0.0),
        Value::Array(a) => !a.is_empty() as i64 as f64,
        Value::Object(o) => !o.is_empty() as i64 as f64,
    }
}

/// `(int)$v` for a decoded JSON value.
pub fn php_intval(v: &Value) -> i64 {
    fn from_f64(f: f64) -> i64 {
        if f.is_finite() && f.abs() < 9.2e18 { f.trunc() as i64 } else { 0 }
    }
    match v {
        Value::Null => 0,
        Value::Bool(b) => *b as i64,
        Value::Number(n) => n.as_i64().unwrap_or_else(|| from_f64(n.as_f64().unwrap_or(0.0))),
        Value::String(s) => {
            let p = numeric_prefix(s);
            if p.bytes().any(|b| matches!(b, b'.' | b'e' | b'E')) {
                from_f64(p.parse::<f64>().unwrap_or(0.0))
            } else {
                // an integer string past PHP_INT_MAX saturates
                p.trim_start_matches('+').parse::<i64>().unwrap_or_else(|_| if p.is_empty() { 0 } else if p.starts_with('-') { i64::MIN } else { i64::MAX })
            }
        }
        Value::Array(a) => !a.is_empty() as i64,
        Value::Object(o) => !o.is_empty() as i64,
    }
}

/// `(string)$v` for a decoded JSON value (floats as PHP 8 prints them, for the values these checks meet).
pub fn php_str(v: &Value) -> String {
    match v {
        Value::Null | Value::Bool(false) => String::new(),
        Value::Bool(true) => "1".into(),
        Value::String(s) => s.clone(),
        Value::Number(n) => match (n.as_i64(), n.as_f64()) {
            (Some(i), _) => i.to_string(),
            (None, Some(f)) if f.fract() == 0.0 && f.abs() < 1e15 => format!("{f:.0}"),
            (None, Some(f)) => f.to_string(),
            _ => n.to_string(),
        },
        Value::Array(_) | Value::Object(_) => "Array".into(),
    }
}

/// `max($a, $b)` for two floats (the first wins a tie, so `max(0.0, -0.0)` is `0.0`).
pub fn php_max(a: f64, b: f64) -> f64 {
    if b > a { b } else { a }
}

/// `php_intpow10`: the exact table up to 1e22, `pow` beyond.
fn intpow10(power: i32) -> f64 {
    const TABLE: [f64; 23] = [1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22];
    if (0..=22).contains(&power) { TABLE[power as usize] } else { 10f64.powf(power as f64) }
}

/// `round($value, $places)`: PHP 8.3's `_php_math_round` (half away from zero, with its pre-rounding to 15 digits).
pub fn php_round(value: f64, places: i32) -> f64 {
    fn helper(v: f64) -> f64 {
        if v >= 0.0 { (v + 0.5).floor() } else { (v - 0.5).ceil() }
    }
    if !value.is_finite() || value == 0.0 {
        return value;
    }
    let precision_places = 14 - value.abs().log10().floor() as i32;
    let f1 = intpow10(places.abs());
    let mut tmp;
    if precision_places > places && precision_places - 15 < places {
        let basic = if precision_places >= 0 { value * intpow10(precision_places) } else { value / intpow10(-precision_places) };
        tmp = helper(basic);
        tmp /= intpow10((places - precision_places).abs());
    } else {
        tmp = if places >= 0 { value * f1 } else { value / f1 };
        if tmp.abs() >= 1e15 {
            return value;
        }
    }
    tmp = helper(tmp);
    if places > 0 { tmp / f1 } else { tmp * f1 }
}

/// `number_format($num, $decimals, $decPoint, $thousandsSep)`.
pub fn number_format(num: f64, decimals: usize, dec_point: &str, thousands: &str) -> String {
    let mut d = php_round(num, decimals as i32);
    let mut negative = false;
    if d < 0.0 {
        negative = true;
        d = -d;
    }
    if d == 0.0 {
        d = 0.0; // never "-0.00"
        negative = false;
    }
    let formatted = format!("{d:.decimals$}");
    let (int_part, frac) = match formatted.split_once('.') {
        Some((a, b)) => (a.to_string(), Some(b.to_string())),
        None => (formatted.clone(), None),
    };
    let mut out = String::new();
    if negative {
        out.push('-');
    }
    for (i, c) in int_part.chars().enumerate() {
        if i > 0 && (int_part.len() - i) % 3 == 0 {
            out.push_str(thousands);
        }
        out.push(c);
    }
    if let Some(f) = frac.filter(|_| decimals > 0) {
        out.push_str(dec_point);
        out.push_str(&f);
    }
    out
}

/// A PHP float as `json_encode` writes it: a whole number without a fraction (`5.0` → `5`), so it goes into the JSON
/// value as an integer; other values keep the shortest form, as PHP's `serialize_precision = -1` does.
pub fn php_float_json(f: f64) -> Value {
    if f.is_finite() && f.fract() == 0.0 && f.abs() < 1e17 {
        json!(f as i64)
    } else {
        json!(f)
    }
}

/// `rawurlencode($s)`.
pub fn rawurlencode(s: &str) -> String {
    let mut out = String::new();
    for &b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `json_encode($v)` (no flags: non-ASCII as `\uXXXX`, `/` escaped).
pub fn json_default(v: &Value) -> Vec<u8> {
    String::from_utf8_lossy(&crate::seal::php_json(v)).replace('/', "\\/").into_bytes()
}

/// `json_encode($v, JSON_UNESCAPED_UNICODE)` (`/` still escaped).
pub fn json_unicode_escaped_slashes(v: &Value) -> Vec<u8> {
    String::from_utf8_lossy(&crate::seal::php_json_unicode(v)).replace('/', "\\/").into_bytes()
}

/// `l8CacheGet($key)` where PHP keeps its cache in files (no APCu): the shard file under `HASHCOD_CACHE_DIR` or
/// `data_storage/cache/shards`, `None` when missing or expired (an expired file is deleted, as PHP does). Where PHP has
/// APCu the file is never written, so this reads nothing and the caller computes the value, as a PHP process whose
/// cache is cold does. (Callers check `security::shared_state_configured()` first: with Redis, PHP reads that.)
pub fn l8_cache_file_get(ctx: &Ctx, key: &str) -> Option<Value> {
    let dir = std::env::var("HASHCOD_CACHE_DIR").ok().filter(|v| !v.is_empty()).map(std::path::PathBuf::from).unwrap_or_else(|| ctx.env.app_dir.join("data_storage/cache/shards"));
    let hash = sha256_hex(format!("l8:{key}").as_bytes());
    let path = dir.join(&hash[0..2]).join(&hash[2..4]).join(format!("c_{}.json", &hash[4..32]));
    let raw = std::fs::read(&path).ok().filter(|r| !r.is_empty())?;
    let decoded: Value = serde_json::from_slice(&raw).ok()?;
    let obj = decoded.as_object()?;
    let val = obj.get("val")?;
    let exp = obj.get("exp").filter(|e| !e.is_null())?;
    let exp = php_intval(exp);
    if exp != 0 && exp < auth::now() {
        let _ = std::fs::remove_file(&path);
        return None;
    }
    Some(val.clone())
}

/// `$_SERVER['HTTP_…']` as PHP's built-in server builds it: of a repeated header only the first value counts; when two
/// spellings map to one variable (`X-A-B`, `X_A_B`) the one sent later wins. `None` when not set.
pub fn server_var(ctx: &Ctx, var: &str) -> Option<String> {
    let want = var.strip_prefix("HTTP_")?;
    let mut found = None;
    for name in ctx.headers.keys() {
        let key: String = name.as_str().chars().map(|c| if c == '-' { '_' } else { c.to_ascii_uppercase() }).collect();
        if key == want {
            found = ctx.headers.get(name).map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned());
        }
    }
    found
}

/// `mldsaHost()` where it is compared with a signed cookie: `Php` for a Host that is not UTF-8.
fn host_checked(ctx: &Ctx) -> Step<String> {
    let raw = ctx.headers.get("host").map(|v| v.as_bytes()).unwrap_or(b"");
    let trimmed = super::env::php_trim_bytes(raw).to_ascii_lowercase();
    match String::from_utf8(trimmed) {
        Ok(h) => Step::Go(h),
        Err(_) => Step::Php,
    }
}

/// `strtolower(preg_replace('/:\d+$/', '', $host))`.
fn host_without_port(host: &str) -> String {
    let lower = host.to_ascii_lowercase();
    if let Some(i) = lower.rfind(':') {
        let tail = &lower[i + 1..];
        if !tail.is_empty() && tail.bytes().all(|b| b.is_ascii_digit()) {
            return lower[..i].to_string();
        }
    }
    lower
}

/// A signed cookie, opened (`mldsaOpen`): `None` when absent or invalid.
fn open_cookie(ctx: &Ctx, name: &str) -> Step<Option<Value>> {
    let raw = ctx.cookie(name).unwrap_or("");
    if raw.is_empty() {
        return Step::Go(None);
    }
    auth::open_signed(&ctx.env, raw)
}

/// `hashcodAuthAdminKey()`.
fn admin_key(ctx: &Ctx) -> Step<String> {
    for name in ["HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"] {
        let Ok(value) = ctx.env.secret(name) else { return Step::Php };
        let value = php_trim(&value);
        if !value.is_empty() {
            return Step::Go(value.to_string());
        }
    }
    Step::Go(String::new())
}

/// A JSON 403 on top of the headers sent so far, as the guards send it.
fn json_403(ctx: &mut Ctx, payload: &Value, unicode: bool) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 403;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.body = if unicode { json_unicode_escaped_slashes(payload) } else { json_default(payload) };
    r
}

/* ================================================================ router.php ================================================================ */

/// `$bootstrapSyncPath`: the path without a leading `/l8` or `/l8-codespace` segment (any case).
pub fn sync_path(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    for prefix in ["/l8", "/l8-codespace"] {
        if lower.starts_with(prefix) && (raw.len() == prefix.len() || raw.as_bytes()[prefix.len()] == b'/') {
            return raw[prefix.len()..].to_string();
        }
    }
    raw.to_string()
}

/// The isolated origins served before any platform code (railway-router.php, then router.php): the docs host and every
/// tokenized project's host (`constanciaProjectHostServe`'s pre-check). `Php` for those.
pub fn project_hosts(ctx: &Ctx) -> Step<()> {
    let host = server_var(ctx, "HTTP_HOST").unwrap_or_default();
    if host_without_port(&host) == "docs.p.hashcodcodespace.dev" {
        return Step::Php;
    }
    let configured = php_trim(&std::env::var("HASHCOD_PROJECTS_DOMAIN").unwrap_or_default()).to_ascii_lowercase();
    let lower = host.to_ascii_lowercase();
    let project = if !configured.is_empty() { lower.contains(&configured) } else { lower.starts_with("p.") || lower.contains(".p.") };
    if project { Step::Php } else { Step::Go(()) }
}

/// router.php's TRACE answer (405).
pub fn trace(ctx: &mut Ctx) -> Option<Reply> {
    if !ctx.method.as_str().eq_ignore_ascii_case("TRACE") {
        return None;
    }
    let mut r = std::mem::take(&mut ctx.out);
    r.remove_header("X-Powered-By");
    r.status = 405;
    r.header("Allow", "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS");
    r.header("Content-Type", "text/plain; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.body = b"Method Not Allowed\n".to_vec();
    Some(r)
}

/// `if (($b = vpnGateBlocks($path)) !== null) vpnGateRespond($b, $path);`
pub fn vpn_gate(ctx: &mut Ctx, path: &str) -> Step<()> {
    match step!(vpn_gate::blocks(ctx, path)) {
        None => Step::Go(()),
        Some(verdict) => Step::Halt(vpn_gate::respond(ctx, &verdict, path)),
    }
}

/// `raasDebtRouterGate($path)`.
pub fn raas_debt_gate(ctx: &mut Ctx, path: &str) -> Step<()> {
    raas_debt::router_gate(ctx, path)
}

/// router.php's refusal of API calls made from users' servers on sibling subdomains (403 `sibling_origin`).
pub fn sibling_origin(ctx: &mut Ctx) -> Step<()> {
    let origin = server_var(ctx, "HTTP_ORIGIN").unwrap_or_default().to_lowercase();
    let sibling_host = if origin.is_empty() {
        String::new()
    } else {
        auth::parse_url_host(origin.as_bytes()).map(|h| String::from_utf8_lossy(&h).into_owned()).unwrap_or_default()
    };
    let own_host = host_without_port(&server_var(ctx, "HTTP_HOST").unwrap_or_default());
    let same_site = server_var(ctx, "HTTP_SEC_FETCH_SITE").as_deref() == Some("same-site");
    if same_site || (!sibling_host.is_empty() && sibling_host != own_host && sibling_host.ends_with(&format!(".{own_host}"))) {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 403;
        r.header("Content-Type", "application/json; charset=utf-8");
        r.header("Cache-Control", "no-store");
        r.body = r#"{"ok":false,"code":"sibling_origin","error":"La API de la plataforma no acepta peticiones desde los servidores de usuarios."}"#.as_bytes().to_vec();
        return Step::Halt(r);
    }
    Step::Go(())
}

const JUPYTER_PATHS: [&str; 3] = ["/api/hashcod-file-code", "/api/hashcod-shared-upload", "/api/hashcod-tokenization"];

/// The Jupyter MFA workspace header guard: a request that names a workspace must come from the same signed-in account
/// (else 409), then `accountAddonGuard('jupyter')` and `platformPaidGuard()`.
pub async fn jupyter_workspace_guard(state: &State, ctx: &mut Ctx, path: &str) -> Step<()> {
    if !JUPYTER_PATHS.contains(&path) {
        return Step::Go(());
    }
    let Some(workspace) = server_var(ctx, "HTTP_X_HASHCOD_JUPYTER_WORKSPACE") else { return Step::Go(()) };
    let session = step!(auth::auth_session(ctx));
    let same = session.as_ref().is_some_and(|s| s.guest_until == 0 && sha256_hex(format!("jupyter-account:{}", s.uid).as_bytes()) == workspace);
    if !same {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 409;
        r.header("Content-Type", "application/json; charset=utf-8");
        r.header("Cache-Control", "no-store");
        r.body = r#"{"ok":false,"error":"La cuenta cambió. Recarga Jupyter MFA antes de continuar."}"#.as_bytes().to_vec();
        return Step::Halt(r);
    }
    // accountAddonGuard('jupyter'): Jupyter MFA is open to every signed-in account that is not an invited guest
    // (accountAddonsWithPro always adds it, and HASHCOD_ADDONS_OPEN opens all), which the check above established.
    platform_paid_guard(state, ctx).await
}

/// Routes router.php dispatches right after the sibling-origin check, before the generic period guard.
const EARLY_ROUTES: &[&str] = &[
    "/api/minired/status", "/api/minired/package", "/api/minired/connection", "/api/minired/feedback", "/api/predecir-rol", "/api/exportar-yaml-aprendido",
    "/api/desplegar", "/api/v1/predict", "/api/open-design", "/api/magpie", "/api/hashcod-review/verify", "/api/hashcod-review/revoked", "/api/platform-requests",
    "/api/policy-consent", "/api/files-cli", "/api/account-qr", "/api/platform-auth", "/api/platform-period", "/api/platform-subscription", "/api/platform-visits",
    "/api/pro/cedula", "/api/speedtest", "/api/ai-chat-gate", "/api/platform-journal", "/api/platform-peak", "/api/ussd/config", "/api/ussd/vincular",
    "/api/platform-habit", "/api/platform-raas", "/api/platform-invite", "/api/hashcod-file-code", "/api/hfm-qr", "/api/hashcod-send", "/api/hatch-share",
    "/api/pdf-launch", "/api/floci-console", "/api/hashcod-cloud",
];

/// `$periodBootstrapRoute`: entrance proofs, runtime security configuration and the routes that check access themselves.
pub fn period_bootstrap_route(path: &str) -> bool {
    const LIST: &[&str] = &[
        "/api/code-access", "/api/mldsa-access", "/api/pqc-actions", "/api/admin-device/status", "/api/admin-device/key-challenge", "/api/admin-device/key",
        "/api/admin-device/passkey-challenge", "/api/admin-device/passkey", "/api/admin-device/passkey-register-options", "/api/admin-device/passkey-register",
        "/api/admin-device/passkeys", "/api/admin-device/passkey-remove", "/api/admin-device/action-challenge", "/api/admin-device/action", "/api/admin-device/audit",
        "/api/admin/user-stats", "/api/admin/accounts", "/api/admin/account-delete", "/api/admin/raas-spend", "/api/admin/raas-payment", "/api/admin/raas-prices",
        "/api/admin/search", "/api/admin/search-answer", "/api/admin/dokploy", "/api/public/overview", "/api/admin/sessions", "/api/admin/pro-grant",
        "/api/admin/pro-revoke", "/api/admin/addon-grant", "/api/admin/addon-revoke", "/api/admin/ai-requests", "/api/admin/ai-request-decide",
        "/api/admin/uploaded-files", "/api/admin/uploaded-file", "/api/admin/factory-gate", "/api/admin/rental-codes", "/api/admin/opencriptg-gate", "/api/admin/ccs",
        "/api/admin/inbox-send", "/api/admin/consigna", "/api/admin/notify", "/api/admin/mrn", "/api/admin/dgii-listado", "/api/admin/minired", "/api/inbox",
        "/api/issue-tickets", "/api/hashcod-tokenization", "/hashcod-tokenization.php", "/api/nodes", "/api/nodes/agent", "/api/nodes/report", "/api/admin/nodes",
        "/api/admin/node", "/api/admin/node-reports", "/api/admin/node-report", "/api/ai-access", "/api/ai-access/request", "/api/ai-access/status", "/api/intake",
        "/api/admin/intake", "/api/admin/intake/open", "/api/admin/intake/file", "/api/admin/intake/key", "/api/admin/intake/delete",
        "/api/cloudflare/turnstile/config", "/api/hashcod-builder-review", "/api/twindesk",
    ];
    LIST.contains(&path)
        || path.starts_with("/api/constancia/") // also covers /api/constancia/public/HC-… and /api/constancia/ledger-head
        || path == "/api/admin/market"
        || path == "/api/hashcod-market"
        || path == "/api/neural/webhook"
}

/// The paths the generic period guard covers: `~^/(?:api/|hashcod-(?:workspace|file-vault|sync\.php)|toolbox-secure\.php)~`.
pub fn period_guard_path(path: &str) -> bool {
    let Some(rest) = path.strip_prefix('/') else { return false };
    rest.starts_with("api/")
        || rest.starts_with("hashcod-workspace")
        || rest.starts_with("hashcod-file-vault")
        || rest.starts_with("hashcod-sync.php")
        || rest.starts_with("toolbox-secure.php")
}

/// The `$requirePro` router.php passes to the generic guard.
pub fn period_requires_pro(path: &str) -> bool {
    !["/api/hashcod-tokenization", "/hashcod-tokenization.php", "/api/hashcod-review", "/api/hashcod-comments", "/api/neural/sesion", "/api/neural/estado"].contains(&path)
        && !["/api/hashcod-builder", "/api/hashcod-shared-storage", "/api/hashcod-craft", "/api/toolbook", "/api/toolbook/avatar", "/api/gitdock"].contains(&path)
        && !path.starts_with("/api/drawdb-share/")
        && !path.starts_with("/api/pi-agent/")
}

/// The `$peak` router.php passes: every tool route except the autosave of the user's own work.
pub fn period_peak(path: &str) -> bool {
    !(path.starts_with("/hashcod-workspace") || path.starts_with("/hashcod-sync.php"))
}

/// The background controllers router.php dispatches after the period guard (`$bootstrapController`).
fn bootstrap_controller(path: &str) -> bool {
    path.starts_with("/api/skill-chat/")
        || [
            "/api/hashcod-review", "/api/hashcod-tokenization", "/hashcod-tokenization.php", "/api/nodes", "/api/nodes/agent", "/api/nodes/report", "/api/issue-tickets",
            "/api/inbox", "/api/sherlock", "/api/mailflare", "/api/cloudroom", "/hashcod-sync.php", "/api/hashcod-sync", "/toolbox-secure.php", "/api/toolbox-secure",
            "/hashcod-file-vault.php", "/api/hashcod-file-vault", "/hashcod-file-vault-fast-upload.php", "/api/hashcod-file-vault-fast-upload", "/api/hashcod-file-text",
            "/api/hashcod-shared-files", "/api/hashcod-shared-upload", "/api/hashcod-shared-state", "/api/hashcod-shared-text-editor", "/api/hashcod-shared-storage",
            "/api/hashcod-builder", "/api/hashcod-builder-review",
        ]
        .contains(&path)
}

/// The non-API paths whose controllers run behind these gates (the other non-API paths are pages, installers, webhooks
/// and files that router.php serves itself: those stay in PHP).
const CONTROLLER_PAGES: [&str; 5] = ["/hashcod-tokenization.php", "/hashcod-sync.php", "/toolbox-secure.php", "/hashcod-file-vault.php", "/hashcod-file-vault-fast-upload.php"];

/// Routes router.php dispatches between the ML-DSA permit check and the web security bootstrap.
fn pre_bootstrap_route(path: &str) -> bool {
    [
        "/api/mldsa-access", "/api/hashcod-coupon", "/api/hashcod-text-editor", "/api/neural/estado", "/api/neural/sesion", "/api/neural/webhook", "/api/hin/sign-card",
        "/api/hin/activate-card", "/api/hin/export-package", "/api/hin/train", "/api/markdown-tools", "/api/hin/gate-check", "/api/hashcod-comments",
        "/api/entry-product-editor", "/api/device-usage", "/api/twindesk",
    ]
    .contains(&path)
}

/// `pqaRequirePermitForMutation($path)`: with strict mode on, a state-changing request needs a signed permit, which
/// only PHP validates (`Php`).
pub fn pqa_permit(ctx: &Ctx, path: &str) -> Step<()> {
    let value = match ctx.env.secret("HASHCOD_PQC_ACTION_ENFORCE") {
        Ok(v) if !v.is_empty() => v,
        Ok(_) => "0".to_string(),
        Err(_) => return Step::Php,
    };
    if !["1", "true", "yes", "on"].contains(&php_trim(&value).to_ascii_lowercase().as_str()) {
        return Step::Go(());
    }
    let method = ctx.method.as_str().to_ascii_uppercase();
    if !["POST", "PUT", "PATCH", "DELETE"].contains(&method.as_str()) || path == "/api/pqc-actions" || path == "/api/twindesk" {
        return Step::Go(());
    }
    Step::Php
}

/// `adminProtectedPath($path)`.
fn admin_protected_path(path: &str) -> bool {
    path.starts_with("/api/admin/")
        || ["/api/auth/dilithium-active-key", "/api/auth/list-accounts", "/api/auth/suspend-account", "/api/auth/reactivate-account", "/api/auth/delete-account", "/api/auth/delete"]
            .contains(&path)
}

/// Everything router.php runs before dispatching an `/api/` route (and the background controllers), in its order.
/// The gates every request passes before router.php dispatches it (VPN, RaaS debt, Jupyter workspace, sibling
/// origin), after the host and TRACE checks. Routes whose handler runs router.php's later steps itself (period guard,
/// permit check, web bootstrap) use only this part: see `routes::GATES_ONLY`. `path` is the `/l8`-stripped path.
pub async fn router_gates(state: &State, ctx: &mut Ctx, path: &str) -> Step<()> {
    let path = path.to_string();
    step!(vpn_gate(ctx, &path));
    if path == "/api/raas-debt" {
        return Step::Go(());
    }
    step!(raas_debt_gate(ctx, &path));
    step!(jupyter_workspace_guard(state, ctx, &path).await);
    if path.starts_with("/api/") {
        step!(sibling_origin(ctx));
    }
    Step::Go(())
}

/// Host checks, TRACE and `router_gates` only (see `router_gates`).
pub async fn router_prelude_gates_only(state: &State, ctx: &mut Ctx) -> Step<()> {
    step!(project_hosts(ctx));
    if ctx.path.starts_with("//") {
        return Step::Php;
    }
    if let Some(reply) = trace(ctx) {
        return Step::Halt(reply);
    }
    let path = sync_path(&ctx.path);
    router_gates(state, ctx, &path).await
}

pub async fn router_prelude(state: &State, ctx: &mut Ctx) -> Step<()> {
    step!(project_hosts(ctx));
    if ctx.path.starts_with("//") {
        return Step::Php; // parse_url() would read "//x/y" as a host
    }
    let path = sync_path(&ctx.path);
    let api = path.starts_with("/api/");
    if !api && !CONTROLLER_PAGES.contains(&path.as_str()) {
        return Step::Php;
    }
    if let Some(reply) = trace(ctx) {
        return Step::Halt(reply);
    }
    // /ussd, /gitdock/*, /sms run before the VPN gate (not API paths: already left to PHP); /api/vpn-gate is next.
    if path == "/api/vpn-gate" {
        return Step::Go(());
    }
    step!(router_gates(state, ctx, &path).await);
    if path == "/api/raas-debt" {
        return Step::Go(()); // answered right after the VPN gate (router_gates stops there for it)
    }
    if EARLY_ROUTES.contains(&path.as_str()) {
        return Step::Go(());
    }
    if !period_bootstrap_route(&path) && period_guard_path(&path) {
        step!(platform_period_guard(state, ctx, period_requires_pro(&path), period_peak(&path)).await);
    }
    if ["/api/toolbook", "/api/toolbook/avatar", "/api/gitdock"].contains(&path.as_str()) || bootstrap_controller(&path) {
        return Step::Go(());
    }
    if ["/api/pqc-actions", "/api/code-access", "/api/crystalsin-access"].contains(&path.as_str()) {
        return Step::Go(());
    }
    step!(pqa_permit(ctx, &path));
    if pre_bootstrap_route(&path) {
        return Step::Go(());
    }
    step!(security::bootstrap(ctx, "web"));
    if ctx.method.as_str() == "OPTIONS" {
        let mut r = std::mem::take(&mut ctx.out);
        if ctx.path == "/api/constancia/public/verify-batch" {
            r.remove_header("Access-Control-Allow-Credentials");
            r.header("Access-Control-Allow-Origin", "*");
            r.header("Access-Control-Allow-Methods", "POST, OPTIONS");
            r.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
            r.header("Access-Control-Max-Age", "600");
        }
        r.status = 204;
        // PHP's built-in server adds its default Content-type to a response that set none, a 204 included.
        return Step::Halt(super::router_steps::with_default_content_type(r));
    }
    if ["/api/ai-access", "/api/ai-access/request", "/api/ai-access/status", "/api/intake"].contains(&path.as_str()) {
        return Step::Go(());
    }
    // adminDeviceApi($uri): its status read is answered in Rust (routes/admin_device_status.rs, which hands to PHP every
    // case that would read the admin session); the rest of it and the administrator's routes: the admin session is PHP's.
    if path == "/api/admin-device/status" {
        return Step::Go(());
    }
    if path.starts_with("/api/admin-device/") {
        return Step::Php;
    }
    // The administrator's routes: only those registered in Rust reach this point, and each runs PHP's `adminRequire()`
    // (or the OpencriptG gate's credential check) itself with core::admin_session, handing to PHP whatever needs the
    // PHP session. adminDeviceApi() returns at once for these paths, so nothing else runs between here and there.
    if admin_protected_path(&path) {
        return Step::Go(());
    }
    if api { Step::Go(()) } else { Step::Php }
}

/* ================================================================ platform-period-lib.php ================================================================ */

/// `POLICY_CONSENT_VERSION` (`HASHCOD_POLICIES_VERSION`, platform-policies.php).
pub const POLICY_CONSENT_VERSION: &str = "2026.12.03-1";

/// `policyConsentValid()`.
pub fn policy_consent_valid(ctx: &Ctx) -> Step<bool> {
    let Some(d) = step!(open_cookie(ctx, "hashcod_policy_consent_v1")) else { return Step::Go(false) };
    let host = step!(host_checked(ctx));
    let receipt_ok = d
        .get("receipt")
        .and_then(Value::as_str)
        .is_some_and(|r| r.len() == 36 && r.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c) || c == b'-'));
    Step::Go(
        d.get("kind").and_then(Value::as_str) == Some("policy-consent-v1")
            && php_str(d.get("host").unwrap_or(&Value::Null)) == host
            && d.get("version").and_then(Value::as_str) == Some(POLICY_CONSENT_VERSION)
            && receipt_ok
            && d.get("acceptedAt").and_then(Value::as_i64).is_some(),
    )
}

/// `policyConsentGuard()`.
pub fn policy_consent_guard(ctx: &mut Ctx) -> Step<()> {
    if step!(policy_consent_valid(ctx)) {
        return Step::Go(());
    }
    Step::Halt(json_403(ctx, &json!({"ok": false, "code": "policy_consent_required", "error": "Acepta las Políticas de uso y privacidad para continuar."}), true))
}

/// `guestActive()`: an invited guest's own 5-day window on this browser.
pub fn guest_active(ctx: &Ctx) -> Step<bool> {
    let Some(d) = step!(open_cookie(ctx, "hashcod_guest_v1")) else { return Step::Go(false) };
    let host = step!(host_checked(ctx));
    Step::Go(
        d.get("kind").and_then(Value::as_str) == Some("guest-v1")
            && php_str(d.get("host").unwrap_or(&Value::Null)) == host
            && d.get("expiresAt").and_then(Value::as_i64).is_some_and(|e| e > auth::now()),
    )
}

/// `platformPeriodActive()`.
pub fn period_active(ctx: &Ctx) -> Step<bool> {
    if !step!(auth::auth_ok(ctx)) {
        return Step::Go(false);
    }
    if step!(guest_active(ctx)) {
        return Step::Go(true);
    }
    let Some(d) = step!(auth::period_data(ctx)) else { return Step::Go(false) };
    Step::Go(
        d.get("state").and_then(Value::as_str) == Some("active")
            && d.get("days").and_then(Value::as_i64).is_some_and(|n| [10, 20, 30, 60].contains(&n))
            && d.get("expiresAt").and_then(Value::as_i64).is_some_and(|e| e > auth::now())
            && d.get("token").and_then(Value::as_str).is_some_and(|t| !t.is_empty()),
    )
}

/// `platformPeriodExpired()`.
pub fn period_expired(ctx: &Ctx) -> Step<bool> {
    let Some(d) = step!(auth::period_data(ctx)) else { return Step::Go(false) };
    Step::Go(d.get("state").and_then(Value::as_str) == Some("expired") || (!php_empty(d.get("expiresAt")) && php_intval(&d["expiresAt"]) <= auth::now()))
}

/// `platformProActive()` (`platformProEnds() !== null`). The term signed into the period cookie suffices; without it,
/// an account grant needs the account service (or PHP's cache of it): `Php`.
pub fn pro_active(ctx: &Ctx) -> Step<bool> {
    if !step!(period_active(ctx)) {
        return Step::Go(false);
    }
    let data = step!(auth::period_data(ctx));
    let signed = data.as_ref().and_then(|d| d.get("proExpiresAt")).and_then(Value::as_i64).is_some_and(|t| t > auth::now());
    if step!(auth::auth_session(ctx)).is_none() || signed || step!(admin_key(ctx)).is_empty() {
        return Step::Go(signed);
    }
    Step::Php
}

/// `platformTrialActive()`.
pub fn trial_active(ctx: &Ctx) -> Step<bool> {
    if !step!(period_active(ctx)) {
        return Step::Go(false);
    }
    let data = step!(auth::period_data(ctx));
    Step::Go(data.as_ref().and_then(|d| d.get("trialEndsAt")).and_then(Value::as_i64).is_some_and(|t| t > auth::now()))
}

/// `platformToolsActive()`: paid Pro, the free month or a guest window. (The cheap checks first: the answer is the
/// same, and only Pro may need the account service.)
pub fn tools_active(ctx: &Ctx) -> Step<bool> {
    if step!(trial_active(ctx)) || step!(guest_active(ctx)) {
        return Step::Go(true);
    }
    pro_active(ctx)
}

/// `pqAccountsNormalizeDni($email)`: 11 digits with a valid Luhn check digit.
fn normalize_dni(value: &str) -> Option<String> {
    let digits: String = value.chars().filter(char::is_ascii_digit).collect();
    if digits.len() != 11 {
        return None;
    }
    let (core, check) = digits.split_at(10);
    let (mut sum, mut double) = (0u32, true);
    for c in core.bytes().rev() {
        let mut d = (c - b'0') as u32;
        if double {
            d *= 2;
            if d > 9 {
                d -= 9;
            }
        }
        sum += d;
        double = !double;
    }
    ((10 - sum % 10) % 10).to_string().eq(check).then_some(digits)
}

/// `hashcodAuthRentalActive() !== null`. A session cookie without its rental makes PHP look for it in the account
/// registry (Supabase storage) or the account service: `Php` when either would be asked.
pub fn rental_active(ctx: &Ctx) -> Step<bool> {
    let Some(session) = step!(auth::auth_session(ctx)) else { return Step::Go(false) };
    if session.rental.is_none() && !session.uid.is_empty() {
        if security::shared_state_configured() {
            return Step::Php; // its cache lives in Redis
        }
        if ctx.env.app_dir.join("pq-accounts-lib.php").is_file() && normalize_dni(&session.email).is_some() {
            return Step::Php;
        }
        if !step!(admin_key(ctx)).is_empty() {
            return Step::Php;
        }
    }
    Step::Go(session.rental.is_some_and(|r| r.expires_at > auth::now()))
}

/// The 403 both guards send when the period or the plan is missing (`json_encode` without flags).
fn period_denied(ctx: &mut Ctx, pro_required: bool, expired: bool) -> Reply {
    let code = if pro_required { "subscription_required" } else if expired { "platform_period_expired" } else { "platform_period_required" };
    let error = if pro_required {
        "Esta función requiere Premium+. Solicita la activación de tu cuenta al administrador."
    } else {
        "Inicia la sesión desde Entrar Gratis. Si ya entraste, recarga la plataforma."
    };
    json_403(ctx, &json!({"ok": false, "code": code, "error": error}), false)
}

/// `platformPeriodGuard($requirePro, $peak)`.
pub async fn platform_period_guard(_state: &State, ctx: &mut Ctx, require_pro: bool, peak: bool) -> Step<()> {
    step!(policy_consent_guard(ctx));
    step!(raas_debt::not_blocked(ctx, None));
    let active = step!(period_active(ctx));
    if active && (!require_pro || step!(tools_active(ctx))) {
        if require_pro && peak {
            step!(peak::guard(ctx).await);
        }
        return Step::Go(());
    }
    let expired = step!(period_expired(ctx));
    Step::Halt(period_denied(ctx, active && require_pro, expired))
}

/// `platformPaidGuard()`: strictly paid (the free month does not open it).
pub async fn platform_paid_guard(_state: &State, ctx: &mut Ctx) -> Step<()> {
    step!(policy_consent_guard(ctx));
    step!(raas_debt::not_blocked(ctx, None));
    let active = step!(period_active(ctx));
    if active {
        // platformProActive() || hashcodAuthRentalActive(): the cookie's own rental first (same answer, no lookup).
        let cookie_rental = step!(auth::auth_session(ctx)).and_then(|s| s.rental).is_some_and(|r| r.expires_at > auth::now());
        if cookie_rental || step!(pro_active(ctx)) || step!(rental_active(ctx)) {
            return Step::Go(());
        }
    }
    let expired = if active { false } else { step!(period_expired(ctx)) };
    Step::Halt(period_denied(ctx, active, expired))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::env::Env;
    use crate::core::{parse_cookies, Reply};
    use crate::seal::Secret;
    use hyper::header::{HeaderMap, HeaderName, HeaderValue};
    use hyper::Method;
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::path::PathBuf;
    use std::process::{Child, Command, Stdio};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef";
    const HOST: &str = "hashcodcodespace.dev";
    const UID: &str = "0b5e6f2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
    /// 2026-12-19 20:10 UTC: 16:10 in Santo Domingo, inside the 16:00 TBU pause.
    const PAUSE: i64 = 1797711000;
    /// 2027-02-01 00:00 UTC: December 2026 is closed and its debt overdue.
    const FEB_2027: i64 = 1801440000;

    /// The tests that set process variables (clocks, HASHCOD_PEAK_OFF) run one at a time.
    static ENV_LOCK: Mutex<()> = Mutex::new(());

    fn now() -> i64 {
        auth::now()
    }

    /* ---------------------------------------------------------------- unit ---------------------------------------------------------------- */

    #[test]
    fn helpers() {
        assert_eq!(sync_path("/l8/api/x"), "/api/x");
        assert_eq!(sync_path("/L8-Codespace/api/x"), "/api/x");
        assert_eq!(sync_path("/l8"), "");
        assert_eq!(sync_path("/l8x/api"), "/l8x/api");
        assert_eq!(host_without_port("Example.COM:8080"), "example.com");
        assert_eq!(host_without_port("a:1:2"), "a:1");
        assert_eq!(number_format(1234567.891, 2, ".", ","), "1,234,567.89");
        assert_eq!(number_format(-0.001, 2, ".", ""), "0.00");
        assert_eq!(php_intval(&json!("12abc")), 12);
        assert_eq!(php_intval(&json!(" 1e3")), 1000);
        assert_eq!(php_floatval(&json!("2.50 USD")), 2.5);
        assert_eq!(rawurlencode("a b/ñ~"), "a%20b%2F%C3%B1~");
        assert!(period_bootstrap_route("/api/constancia/public/HC-2026-000001"));
        assert!(!period_bootstrap_route("/api/toolbook"));
        assert!(period_requires_pro("/api/hashcod-text-editor"));
        assert!(!period_requires_pro("/api/drawdb-share/x"));
        assert!(!period_peak("/hashcod-sync.php"));
        assert_eq!(normalize_dni("x"), None);
        assert_eq!(normalize_dni("1234-5678-903").as_deref(), Some("12345678903"));
    }

    /* ---------------------------------------------------------------- PHP ---------------------------------------------------------------- */

    fn php_available() -> bool {
        Command::new("php").arg("-v").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
    }

    fn clean_process_env() -> bool {
        ["L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "HASHCOD_REQUIRE_LOGIN", "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "HASHCOD_VPN_GATE"]
            .iter()
            .all(|k| std::env::var(k).is_err())
            && !crate::core::env::shared_kv_enabled()
    }

    macro_rules! need_php {
        () => {
            if !php_available() || !clean_process_env() {
                eprintln!("php not on PATH (or platform settings in the environment): parity test skipped");
                return;
            }
        };
    }

    fn repo_root() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
    }

    /// A copy of the PHP app (top-level *.php hard-linked) with its own data_storage/, route files replaced by stubs
    /// that answer `ROUTE-REACHED`, and the same settings for both sides.
    struct App {
        _dir: tempfile::TempDir,
        app: PathBuf,
        secrets: PathBuf,
        vars: Vec<(String, String)>,
    }

    const STUBS: [&str; 6] = ["toolbook-dock-api.php", "hashcod-text-editor.php", "platform-peak-api.php", "hashcod-file-code-api.php", "groq-chat.php", "toolbox-secure.php"];

    impl App {
        fn new() -> App {
            let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/php-parity");
            std::fs::create_dir_all(&base).unwrap();
            let dir = tempfile::tempdir_in(&base).unwrap();
            let app = dir.path().join("app");
            let secrets = dir.path().join("secrets");
            std::fs::create_dir_all(&app).unwrap();
            std::fs::create_dir_all(&secrets).unwrap();
            for entry in std::fs::read_dir(repo_root()).unwrap() {
                let path = entry.unwrap().path();
                if path.is_file() && path.extension().is_some_and(|e| e == "php") {
                    let to = app.join(path.file_name().unwrap());
                    if std::fs::hard_link(&path, &to).is_err() {
                        std::fs::copy(&path, &to).unwrap();
                    }
                }
            }
            for stub in STUBS {
                // Remove the hard link first: writing through it would change the repository's file.
                std::fs::remove_file(app.join(stub)).unwrap();
                std::fs::write(app.join(stub), "<?php\necho 'ROUTE-REACHED';\n").unwrap();
            }
            let mut a = App { _dir: dir, app, secrets, vars: Vec::new() };
            a.set("L8_ACCESS_GATE_COOKIE_SECRET", KEY);
            a
        }
        fn set(&mut self, name: &str, value: &str) {
            std::fs::write(self.secrets.join(name), value).unwrap();
            self.vars.push((name.into(), value.into()));
        }
        fn env(&self) -> Arc<Env> {
            Arc::new(Env { app_dir: self.app.clone(), secrets_dir: self.secrets.clone() })
        }
        /// `php -S` on router.php with the app's settings plus `extra` process variables.
        fn serve(&self, extra: &[(&str, &str)]) -> Server {
            let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
            let child = Command::new("php")
                .args(["-d", "display_errors=stderr", "-S", &format!("127.0.0.1:{port}"), "router.php"])
                .current_dir(&self.app)
                .env_clear()
                .env("PATH", std::env::var("PATH").unwrap_or_default())
                .envs(self.vars.iter().map(|(k, v)| (k.as_str(), v.as_str())))
                .envs(extra.iter().copied())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let started = Instant::now();
            while TcpStream::connect(("127.0.0.1", port)).is_err() {
                assert!(started.elapsed() < Duration::from_secs(10), "php -S did not start");
                std::thread::sleep(Duration::from_millis(20));
            }
            Server { child, port }
        }
        fn script(&self, code: &str, extra: &[(&str, &str)]) -> String {
            let out = Command::new("php")
                .args(["-d", "display_errors=stderr", "-r", code])
                .current_dir(&self.app)
                .env_clear()
                .env("PATH", std::env::var("PATH").unwrap_or_default())
                .envs(self.vars.iter().map(|(k, v)| (k.as_str(), v.as_str())))
                .envs(extra.iter().copied())
                .output()
                .unwrap();
            assert!(out.status.success(), "php -r failed: {}", String::from_utf8_lossy(&out.stderr));
            String::from_utf8(out.stdout).unwrap()
        }
    }

    struct Server {
        child: Child,
        port: u16,
    }

    impl Drop for Server {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    struct PhpReply {
        status: u16,
        headers: Vec<(String, String)>,
        body: Vec<u8>,
    }

    impl Server {
        fn send(&self, method: &str, path: &str, headers: &[(String, String)]) -> PhpReply {
            let mut stream = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
            let mut req = format!("{method} {path} HTTP/1.0\r\n");
            for (k, v) in headers {
                req.push_str(&format!("{k}: {v}\r\n"));
            }
            req.push_str("\r\n");
            stream.write_all(req.as_bytes()).unwrap();
            let mut raw = Vec::new();
            stream.read_to_end(&mut raw).unwrap();
            let split = raw.windows(4).position(|w| w == b"\r\n\r\n").expect("a full response");
            let head = String::from_utf8_lossy(&raw[..split]).into_owned();
            let body = raw[split + 4..].to_vec();
            let mut lines = head.lines();
            let status = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
            let headers = lines
                .filter_map(|l| l.split_once(": ").map(|(n, v)| (n.to_string(), v.to_string())))
                .filter(|(n, _)| !["host", "date", "connection", "x-powered-by"].contains(&n.to_ascii_lowercase().as_str()))
                .collect();
            PhpReply { status, headers, body }
        }
    }

    fn state(env: Arc<Env>) -> State {
        use hyper_util::client::legacy::Client;
        use hyper_util::rt::TokioExecutor;
        State { upstream: "127.0.0.1:1".into(), client: Client::builder(TokioExecutor::new()).build_http(), edge: crate::core::hcs::Edge::new(), env }
    }

    fn ctx(env: Arc<Env>, method: &str, path: &str, headers: &[(String, String)]) -> Ctx {
        let mut map = HeaderMap::new();
        for (k, v) in headers {
            map.append(HeaderName::from_bytes(k.to_ascii_lowercase().as_bytes()).unwrap(), HeaderValue::from_str(v).unwrap());
        }
        Ctx {
            method: Method::from_bytes(method.as_bytes()).unwrap(),
            path: path.split('?').next().unwrap().to_string(),
            query: path.split_once('?').map(|(_, q)| q.to_string()).unwrap_or_default(),
            cookies: parse_cookies(&map),
            headers: map,
            remote_addr: "127.0.0.1".parse().unwrap(),
            body: Vec::new(),
            out: Reply::new(),
            env,
        }
    }

    fn seal(v: Value) -> String {
        crate::core::auth::raw_url_encode(&Secret::from_value(KEY).seal(&v))
    }

    fn consent() -> String {
        format!("hashcod_policy_consent_v1={}", seal(json!({"kind": "policy-consent-v1", "host": HOST, "version": POLICY_CONSENT_VERSION, "receipt": "0123abcd-0123-4567-89ab-0123456789ab", "acceptedAt": now() - 10})))
    }

    fn period(extra: Value) -> String {
        let mut p = json!({"kind": "platform-period-v1", "host": HOST, "state": "active", "days": 30, "expiresAt": now() + 86400, "token": "tok"});
        for (k, v) in extra.as_object().unwrap() {
            p[k] = v.clone();
        }
        format!("hashcod_platform_period_v1={}", seal(p))
    }

    fn session() -> String {
        format!("hashcod_auth_v1={}", seal(json!({"kind": "auth-v1", "host": HOST, "uid": UID, "email": "persona@example.com", "exp": now() + 3600, "ca": 0, "ep": 0, "guestUntil": 0})))
    }

    fn headers(list: &[(&str, &str)]) -> Vec<(String, String)> {
        let mut h = vec![("Host".to_string(), HOST.to_string())];
        h.extend(list.iter().map(|(k, v)| (k.to_string(), v.to_string())));
        h
    }

    fn cookies(list: &[String]) -> (String, String) {
        ("Cookie".to_string(), list.join("; "))
    }

    #[derive(Debug, PartialEq)]
    enum Want {
        Halt,
        Go,
        Php,
    }

    /// Runs one request through PHP and through `router_prelude`, and checks they agree.
    async fn check(app: &App, server: &Server, method: &str, path: &str, hdrs: &[(String, String)], want: Want, normalize: fn(&[u8]) -> Vec<u8>) -> Option<Reply> {
        let st = state(app.env());
        let mut c = ctx(app.env(), method, path, hdrs);
        let got = router_prelude(&st, &mut c).await;
        let label = format!("{method} {path} {hdrs:?}");
        match (got, want) {
            (Step::Halt(reply), Want::Halt) => {
                let php = server.send(method, path, hdrs);
                assert_eq!(reply.status, php.status, "status of {label}: PHP said {}", String::from_utf8_lossy(&php.body));
                let ours: Vec<(String, String)> = reply.headers.iter().map(|(n, v)| (n.to_ascii_lowercase(), v.clone())).collect();
                let theirs: Vec<(String, String)> = php.headers.iter().map(|(n, v)| (n.to_ascii_lowercase(), v.clone())).collect();
                let nonce = |v: &[(String, String)]| v.iter().map(|(n, x)| (n.clone(), String::from_utf8(normalize(x.as_bytes())).unwrap())).collect::<Vec<_>>();
                assert_eq!(nonce(&ours), nonce(&theirs), "headers of {label}");
                assert_eq!(String::from_utf8_lossy(&normalize(&reply.body)), String::from_utf8_lossy(&normalize(&php.body)), "body of {label}");
                Some(reply)
            }
            (Step::Go(()), Want::Go) => {
                let php = server.send(method, path, hdrs);
                assert_eq!((php.status, String::from_utf8_lossy(&php.body).into_owned()), (200, "ROUTE-REACHED".to_string()), "PHP did not reach the route for {label}");
                None
            }
            (Step::Php, Want::Php) => None,
            (other, want) => panic!("{label}: wanted {want:?}, Rust gave {other:?}"),
        }
    }

    fn same(b: &[u8]) -> Vec<u8> {
        b.to_vec()
    }

    /// The HTML page carries a random nonce: compare with every nonce masked (`nonce-…` and `nonce="…"`).
    fn mask_nonce(b: &[u8]) -> Vec<u8> {
        let s = String::from_utf8_lossy(b).into_owned();
        let mut out = String::new();
        let mut rest = s.as_str();
        while let Some(i) = rest.find("nonce") {
            let after = &rest[i + 5..];
            let lead = if after.starts_with("=\"") { 2 } else if after.starts_with('-') { 1 } else { 0 };
            out.push_str(&rest[..i + 5 + lead]);
            let tail = &after[lead..];
            let n = if lead > 0 { tail.find(|c: char| !(c.is_ascii_alphanumeric() || "+/=".contains(c))).unwrap_or(tail.len()) } else { 0 };
            if n > 0 {
                out.push_str("<N>");
            }
            rest = &tail[n..];
        }
        out.push_str(rest);
        out.into_bytes()
    }

    fn vpn_cache(app: &App, ip: &str, blocked: bool, kind: Option<&str>) {
        let dir = app.app.join("data_storage/security/vpn-gate");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join(format!("{}.json", &sha256_hex(ip.as_bytes())[..40]));
        std::fs::write(file, json!({"blocked": blocked, "kind": kind, "source": "proxycheck", "until": now() + 3600}).to_string()).unwrap();
    }

    #[tokio::test]
    async fn prelude_matches_php() {
        need_php!();
        let _lock = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        std::env::remove_var("HASHCOD_PEAK_OFF");
        // Outside any peak event (13:00 in Santo Domingo), on both sides.
        let calm = (PAUSE - 3 * 3600 - 600).to_string();
        std::env::set_var("HASHCOD_PEAK_CLOCK", &calm);
        let app = App::new();
        let php = app.serve(&[("HASHCOD_PEAK_CLOCK", &calm)]);
        let (c, p) = (consent(), period(json!({})));

        // TRACE, before anything else.
        check(&app, &php, "TRACE", "/api/toolbook", &headers(&[]), Want::Halt, same).await;
        // Project hosts are PHP's.
        check(&app, &php, "GET", "/api/toolbook", &[("Host".into(), "demo.p.hashcodcodespace.dev".into())], Want::Php, same).await;
        check(&app, &php, "GET", "/api/toolbook", &[("Host".into(), "docs.p.hashcodcodespace.dev:443".into())], Want::Php, same).await;
        // Pages and webhooks are PHP's.
        check(&app, &php, "GET", "/ussd", &headers(&[]), Want::Php, same).await;
        // Sibling origin.
        check(&app, &php, "GET", "/api/platform-peak", &headers(&[("Origin", "https://s12.hashcodcodespace.dev")]), Want::Halt, same).await;
        check(&app, &php, "GET", "/api/platform-peak", &headers(&[("Sec-Fetch-Site", "same-site")]), Want::Halt, same).await;
        check(&app, &php, "GET", "/api/platform-peak", &headers(&[("Origin", "https://hashcodcodespace.dev")]), Want::Go, same).await;
        check(&app, &php, "GET", "/api/platform-peak", &headers(&[("Origin", "https://evil.example")]), Want::Go, same).await;
        // Consent, then the period (generic guard, $requirePro = false).
        check(&app, &php, "GET", "/api/toolbook", &headers(&[]), Want::Halt, same).await;
        check(&app, &php, "GET", "/l8/api/toolbook", &headers(&[]), Want::Halt, same).await;
        check(&app, &php, "GET", "/api/toolbook", &headers(&[]).into_iter().chain([cookies(&[c.clone()])]).collect::<Vec<_>>(), Want::Halt, same).await;
        let expired = period(json!({"expiresAt": now() - 5}));
        check(&app, &php, "GET", "/api/toolbook", &headers(&[]).into_iter().chain([cookies(&[c.clone(), expired])]).collect::<Vec<_>>(), Want::Halt, same).await;
        check(&app, &php, "GET", "/api/toolbook", &headers(&[]).into_iter().chain([cookies(&[c.clone(), "hashcod_platform_period_v1=garbage".into()])]).collect::<Vec<_>>(), Want::Halt, same).await;
        check(&app, &php, "GET", "/api/toolbook", &headers(&[]).into_iter().chain([cookies(&[c.clone(), period(json!({"days": 7}))])]).collect::<Vec<_>>(), Want::Halt, same).await;
        check(&app, &php, "GET", "/api/toolbook", &headers(&[]).into_iter().chain([cookies(&[c.clone(), p.clone()])]).collect::<Vec<_>>(), Want::Go, same).await;
        // A tool route ($requirePro): no plan, the free month, the signed Pro term, an invited guest.
        let tool = |list: &[String]| headers(&[]).into_iter().chain([cookies(list)]).collect::<Vec<_>>();
        check(&app, &php, "POST", "/api/hashcod-text-editor", &tool(&[c.clone(), p.clone()]), Want::Halt, same).await;
        check(&app, &php, "POST", "/api/hashcod-text-editor", &tool(&[c.clone(), period(json!({"trialEndsAt": now() + 600}))]), Want::Go, same).await;
        check(&app, &php, "POST", "/api/hashcod-text-editor", &tool(&[c.clone(), period(json!({"proExpiresAt": now() + 600}))]), Want::Go, same).await;
        check(&app, &php, "POST", "/api/hashcod-text-editor", &tool(&[c.clone(), period(json!({"proExpiresAt": now() - 600}))]), Want::Halt, same).await;
        let guest = format!("hashcod_guest_v1={}", seal(json!({"kind": "guest-v1", "host": HOST, "expiresAt": now() + 600})));
        check(&app, &php, "POST", "/api/hashcod-text-editor", &tool(&[c.clone(), guest.clone()]), Want::Go, same).await;
        // A signed-in account without Pro (no account service configured: nothing to look up).
        check(&app, &php, "POST", "/api/hashcod-text-editor", &tool(&[c.clone(), p.clone(), session()]), Want::Halt, same).await;

        // Jupyter MFA workspace guard (before the sibling check), then platformPaidGuard.
        let ws = sha256_hex(format!("jupyter-account:{UID}").as_bytes());
        let jup = |list: &[String], w: &str| headers(&[("X-Hashcod-Jupyter-Workspace", w)]).into_iter().chain([cookies(list)]).collect::<Vec<_>>();
        check(&app, &php, "POST", "/api/hashcod-file-code", &jup(&[c.clone(), p.clone(), session()], "other"), Want::Halt, same).await;
        check(&app, &php, "POST", "/api/hashcod-file-code", &jup(&[c.clone(), p.clone()], &ws), Want::Halt, same).await;
        check(&app, &php, "POST", "/api/hashcod-file-code", &jup(&[session()], &ws), Want::Halt, same).await;
        check(&app, &php, "POST", "/api/hashcod-file-code", &jup(&[c.clone(), session()], &ws), Want::Halt, same).await;
        check(&app, &php, "POST", "/api/hashcod-file-code", &jup(&[c.clone(), session(), period(json!({"trialEndsAt": now() + 600}))], &ws), Want::Halt, same).await;
        check(&app, &php, "POST", "/api/hashcod-file-code", &jup(&[c.clone(), session(), period(json!({"proExpiresAt": now() + 600}))], &ws), Want::Go, same).await;
        let rental = format!(
            "hashcod_auth_v1={}",
            seal(json!({"kind": "auth-v1", "host": HOST, "uid": UID, "email": "persona@example.com", "exp": now() + 3600, "rental": {"plan": "5h", "hours": 5, "startedAt": now() - 60, "expiresAt": now() + 600}}))
        );
        check(&app, &php, "POST", "/api/hashcod-file-code", &jup(&[c.clone(), rental, p.clone()], &ws), Want::Go, same).await;
        // A DNI account without its rental in the cookie: PHP asks the account registry.
        let dni = format!("hashcod_auth_v1={}", seal(json!({"kind": "auth-v1", "host": HOST, "uid": UID, "email": "dni-12345678903@x", "exp": now() + 3600})));
        check(&app, &php, "POST", "/api/hashcod-file-code", &jup(&[c.clone(), dni, p.clone()], &ws), Want::Php, same).await;
        // Without the header the route is reached directly.
        check(&app, &php, "POST", "/api/hashcod-file-code", &headers(&[]), Want::Go, same).await;

        // VPN gate: cached verdicts for a public client address (X-Forwarded-For from the loopback proxy).
        vpn_cache(&app, "8.8.8.8", true, Some("proxy"));
        vpn_cache(&app, "8.8.4.4", true, Some("tor"));
        vpn_cache(&app, "1.1.1.1", true, Some("vpn"));
        vpn_cache(&app, "9.9.9.9", false, None);
        check(&app, &php, "GET", "/api/toolbook", &headers(&[("X-Forwarded-For", "8.8.8.8")]), Want::Halt, same).await;
        check(&app, &php, "GET", "/api/toolbook", &headers(&[("X-Forwarded-For", "8.8.4.4, 10.0.0.1")]), Want::Halt, same).await;
        check(&app, &php, "POST", "/toolbox-secure.php", &headers(&[("X-Forwarded-For", "8.8.4.4"), ("Accept", "text/html,*/*")]), Want::Halt, mask_nonce).await;
        check(&app, &php, "POST", "/toolbox-secure.php", &headers(&[("X-Forwarded-For", "8.8.8.8"), ("Accept", "application/json")]), Want::Halt, same).await;
        check(&app, &php, "GET", "/api/toolbook", &headers(&[("X-Forwarded-For", "1.1.1.1")]), Want::Halt, same).await; // a VPN passes: consent
        check(&app, &php, "GET", "/api/toolbook", &headers(&[("X-Forwarded-For", "9.9.9.9")]), Want::Halt, same).await;
        // /api/vpn-gate answers before the gate (its handler is PHP's vpnGateStatusApi, not stubbed here).
        let st = state(app.env());
        let mut cx = ctx(app.env(), "GET", "/api/vpn-gate", &headers(&[("X-Forwarded-For", "8.8.8.8")]));
        assert!(matches!(router_prelude(&st, &mut cx).await, Step::Go(())));
        // No cached verdict: PHP would ask a provider.
        let st = state(app.env());
        let mut cx = ctx(app.env(), "GET", "/api/toolbook", &headers(&[("X-Forwarded-For", "8.8.8.7")]));
        assert!(matches!(router_prelude(&st, &mut cx).await, Step::Php));

        // The web bootstrap (OPTIONS answer) and a route after it.
        let st = state(app.env());
        let mut cx = ctx(app.env(), "OPTIONS", "/api/groq-chat", &headers(&[]));
        match router_prelude(&st, &mut cx).await {
            Step::Halt(r) => {
                let php_r = php.send("OPTIONS", "/api/groq-chat", &headers(&[]));
                assert_eq!(r.status, php_r.status);
                let names = |h: &[(String, String)]| h.iter().map(|(n, _)| n.to_ascii_lowercase()).collect::<Vec<_>>();
                assert_eq!(names(&r.headers), names(&php_r.headers));
            }
            Step::Php => eprintln!("security bootstrap answered Php here"),
            Step::Go(()) => panic!("OPTIONS must be answered"),
        }
    }

    #[tokio::test]
    async fn peak_pause_matches_php() {
        need_php!();
        let _lock = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let app = App::new();
        let pause = PAUSE.to_string();
        let tool = headers(&[]).into_iter().chain([cookies(&[consent(), period(json!({"trialEndsAt": now() + 600}))])]).collect::<Vec<_>>();
        {
            std::env::set_var("HASHCOD_PEAK_CLOCK", &pause);
            std::env::remove_var("HASHCOD_PEAK_OFF");
            let php = app.serve(&[("HASHCOD_PEAK_CLOCK", &pause)]);
            let r = check(&app, &php, "POST", "/api/hashcod-text-editor", &tool, Want::Halt, same).await.unwrap();
            assert!(String::from_utf8_lossy(&r.body).contains("peak_pause"));
            // A route without $requirePro is not paused.
            check(&app, &php, "GET", "/api/toolbook", &tool, Want::Go, same).await;
        }
        {
            std::env::set_var("HASHCOD_PEAK_OFF", "1");
            let php = app.serve(&[("HASHCOD_PEAK_CLOCK", &pause), ("HASHCOD_PEAK_OFF", "1")]);
            check(&app, &php, "POST", "/api/hashcod-text-editor", &tool, Want::Go, same).await;
        }
        std::env::remove_var("HASHCOD_PEAK_OFF");
        std::env::remove_var("HASHCOD_PEAK_CLOCK");
    }

    #[tokio::test]
    async fn raas_debt_matches_php() {
        need_php!();
        let _lock = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let app = App::new();
        // One signed «raas» charge of US$2.50 in December 2026 (and one with a forged signature, which PHP ignores).
        let env = app.env();
        let c = ctx(env.clone(), "GET", "/", &[]);
        let owner = format!("u:{UID}");
        let zero = "0".repeat(64);
        let mut e1 = json!({"seq": 1, "t": raas_debt::FROM + 86400, "kind": "raas", "label": "Herramienta «X»", "usd": 2.5, "prev": zero});
        let Step::Go(Some(h1)) = raas_debt::journal_sign(&c, &e1, &zero) else { panic!() };
        e1["hash"] = json!(h1);
        let mut e2 = json!({"seq": 2, "t": raas_debt::FROM + 90000, "kind": "raas", "label": "Y", "usd": 99.0, "prev": h1});
        e2["hash"] = json!("f".repeat(64));
        let file = raas_debt::journal_file(&c, &owner);
        std::fs::write(&file, format!("{}\n{}\n", serde_json::to_string(&e1).unwrap(), serde_json::to_string(&e2).unwrap())).unwrap();
        let hdr = |list: &[String]| headers(&[]).into_iter().chain([cookies(list)]).collect::<Vec<_>>();
        let (cs, p, s) = (consent(), period(json!({})), session());

        // February 2027: overdue → blocked (the router gate, before consent).
        let feb = FEB_2027.to_string();
        std::env::set_var("HASHCOD_RAAS_DEBT_CLOCK", &feb);
        {
            let php = app.serve(&[("HASHCOD_RAAS_DEBT_CLOCK", &feb)]);
            let r = check(&app, &php, "GET", "/api/toolbook", &hdr(&[s.clone()]), Want::Halt, same).await.unwrap();
            assert!(String::from_utf8_lossy(&r.body).contains("account_blocked"));
            check(&app, &php, "GET", "/api/toolbook", &hdr(&[cs.clone(), p.clone(), s.clone()]), Want::Halt, same).await;
            // Open routes still answer; without a session nothing is blocked.
            check(&app, &php, "GET", "/api/platform-peak", &hdr(&[s.clone()]), Want::Go, same).await;
            check(&app, &php, "GET", "/api/toolbook", &hdr(&[cs.clone(), p.clone()]), Want::Go, same).await;
            // The Jupyter route checks the debt again in platformPaidGuard: the gate answers first.
            check(&app, &php, "POST", "/api/hashcod-file-code", &hdr(&[s.clone()]), Want::Halt, same).await;
        }
        // A payment of US$3 clears it; until PHP's cached status expires (or raasDebtForget drops it), both still block.
        let pay = raas_debt::payments_file(&c, UID);
        std::fs::write(&pay, r#"{"list":[{"id":"a1","usd":3,"kind":"pago","note":"","at":1,"by":"admin"}]}"#).unwrap();
        {
            let php = app.serve(&[("HASHCOD_RAAS_DEBT_CLOCK", &feb)]);
            check(&app, &php, "GET", "/api/toolbook", &hdr(&[cs.clone(), p.clone(), s.clone()]), Want::Halt, same).await;
        }
        let _ = std::fs::remove_dir_all(app.app.join("data_storage/cache"));
        {
            let php = app.serve(&[("HASHCOD_RAAS_DEBT_CLOCK", &feb)]);
            check(&app, &php, "GET", "/api/toolbook", &hdr(&[cs.clone(), p.clone(), s.clone()]), Want::Go, same).await;
        }
        std::fs::remove_file(&pay).unwrap();
        let _ = std::fs::remove_dir_all(app.app.join("data_storage/cache"));
        // January 2027: due but not yet blocked → the request goes on.
        let jan = (FEB_2027 - 20 * 86400).to_string();
        std::env::set_var("HASHCOD_RAAS_DEBT_CLOCK", &jan);
        {
            let php = app.serve(&[("HASHCOD_RAAS_DEBT_CLOCK", &jan)]);
            check(&app, &php, "GET", "/api/toolbook", &hdr(&[cs.clone(), p.clone(), s.clone()]), Want::Go, same).await;
        }
        // The full status and its public view, as PHP computes them (no cached copy on either side).
        let _ = std::fs::remove_dir_all(app.app.join("data_storage/cache"));
        let Step::Go(Some(status)) = raas_debt::status(&c, UID, FEB_2027) else { panic!() };
        let php_status = app.script(
            &format!("require 'raas-debt-lib.php'; $s = raasDebtStatus('{UID}', {FEB_2027}); unset($s['until']); echo json_encode($s, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES), \"\\n\", json_encode(raasDebtPublic($s), JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);"),
            &[("HASHCOD_CACHE_DIR", "/nonexistent-cache-dir-for-tests")],
        );
        let (php_full, php_public) = php_status.split_once('\n').unwrap();
        assert_eq!(String::from_utf8(crate::seal::php_json_unicode(&status)).unwrap(), php_full);
        assert_eq!(String::from_utf8(crate::seal::php_json_unicode(&raas_debt::public_view(Some(&status)))).unwrap(), php_public);
        std::env::remove_var("HASHCOD_RAAS_DEBT_CLOCK");
    }

    #[test]
    fn round_and_format_match_php() {
        need_php!();
        let app = App::new();
        let values = [0.285, 1.005, 2.675, 1.955, 0.1 + 0.2, 1234.565, -0.125, 5.0, 0.0049999, 99999.995, 1e15 + 0.3, 0.000123456, -2.5, 3.14159, 1.0 / 3.0, 12.345678];
        let list: Vec<String> = values.iter().map(|v| format!("{v:?}")).collect();
        let out = app.script(
            &format!("foreach ([{}] as $v) {{ echo json_encode(round($v, 2)), '|', number_format($v, 2, '.', ','), \"\\n\"; }}", list.join(",")),
            &[],
        );
        for (v, line) in values.iter().zip(out.lines()) {
            let ours = format!("{}|{}", String::from_utf8(crate::seal::php_json(&php_float_json(php_round(*v, 2)))).unwrap(), number_format(*v, 2, ".", ","));
            assert_eq!(ours, line, "for {v}");
        }
    }

    #[test]
    fn peak_report_matches_php() {
        need_php!();
        let _lock = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let app = App::new();
        let entries = vec![
            json!({"seq": 1, "t": PAUSE - 3600, "kind": "visit", "label": "a", "usd": 0, "prev": "", "hash": ""}),
            json!({"seq": 2, "t": PAUSE - 3500, "kind": "upload", "label": "b", "usd": 0, "prev": "", "hash": ""}),
            json!({"seq": 3, "t": PAUSE - 86400 * 2, "kind": "raas", "label": "c", "usd": 0.5, "prev": "", "hash": ""}),
        ];
        let owner = "v:0123456789abcdef0123456789abcdef";
        let c = ctx(app.env(), "GET", "/", &[]);
        let lines: Vec<String> = entries.iter().map(|e| e.to_string()).collect();
        std::fs::write(raas_debt::journal_file(&c, owner), lines.join("\n") + "\n").unwrap();
        for t in [PAUSE, PAUSE - 3600, PAUSE - 4 * 3600 - 300, PAUSE + 7 * 3600] {
            let php = app.script(&format!("require 'platform-peak-lib.php'; echo json_encode(peakReport('{owner}', {t}), JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);"), &[]);
            let Step::Go(list) = raas_debt::journal_entries(&c, owner) else { panic!() };
            assert_eq!(String::from_utf8(crate::seal::php_json_unicode(&peak::report(&list, t))).unwrap(), php, "at {t}");
        }
    }
}
