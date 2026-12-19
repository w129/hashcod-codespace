//! RaaS debt of each account (raas-debt-lib.php, docs/RAAS_DEBT.md), and the part of the daily journal it reads
//! (platform-journal-lib.php: `pjEntries`, `pjSign`).
//!
//! Charges are the account's «raas» journal entries with a valid HMAC since `FROM`; payments are what the
//! administrator recorded. Each UTC month closes on its last day; a balance of at least `MIN_USD` is debt, due on day
//! `DUE_DAY` of the next month at 23:59:59 in the Dominican Republic. Past that, the account is blocked.
//!
//! Shared library (for the router gate, the period guards and the `/api/raas-debt` route):
//! `now`, `valid_uid`, `reference`, `charges_from`, `charges`, `payments`, `due_at`, `compute`, `status`,
//! `session_uid`, `pay_url`, `public_view`, `message`, `deny`, `no_download`, `not_blocked`, `gate_path`,
//! `router_gate`; journal: `journal_valid_owner`, `journal_file`, `journal_entries`, `journal_sign`.
//!
//! `Step::Php` when PHP would read the shared PostgreSQL store (`sharedKvEnabled()`) or the shared Redis cache. PHP
//! keeps the computed status for up to five minutes in its per-process cache (APCu); Rust computes it from the files
//! on each request, which is what a PHP process with a cold cache answers.

#![allow(dead_code)] // shared library: the routes ported next call the rest

use std::path::PathBuf;

use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::Sha256;

use super::gates::{mkdir_0700, number_format, php_empty, php_float_json as num, php_floatval, php_max, php_round, rawurlencode, sha256_hex};
use super::{auth, Ctx, Reply, Step};
use crate::step;

/// `RAAS_DEBT_FROM`: 2026-12-04 00:00 UTC.
pub const FROM: i64 = 1796342400;
/// `RAAS_DEBT_MIN`.
pub const MIN_USD: f64 = 1.00;
/// `RAAS_DEBT_DUE_DAY`.
pub const DUE_DAY: u32 = 15;
/// `RAAS_DEBT_TZ_OFFSET`.
pub const TZ_OFFSET: i64 = -4 * 3600;
/// `RAAS_DEBT_RETENTION_DAYS`.
pub const RETENTION_DAYS: i64 = 90;
/// `RAAS_DEBT_WHATSAPP`.
pub const WHATSAPP: &str = "18294721257";

/// `raasDebtNow()`: `HASHCOD_RAAS_DEBT_CLOCK` (digits) for tests, else `time()`.
pub fn now() -> i64 {
    match std::env::var("HASHCOD_RAAS_DEBT_CLOCK") {
        Ok(c) if !c.is_empty() && c.bytes().all(|b| b.is_ascii_digit()) => c.parse::<i64>().unwrap_or(i64::MAX),
        _ => auth::now(),
    }
}

/// `raasDebtValidUid($uid)`.
pub fn valid_uid(uid: &str) -> bool {
    let b = uid.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, &c)| if [8, 13, 18, 23].contains(&i) { c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(&c) })
}

/// `raasDebtRef($uid)`: «HC-» and 8 characters.
pub fn reference(uid: &str) -> String {
    format!("HC-{}", sha256_hex(format!("raas-ref:{}", uid.to_lowercase()).as_bytes())[..8].to_uppercase())
}

/* ---------------------------------------------------------------- journal ---------------------------------------------------------------- */

/// `pjValidOwner($owner)`: `u:` and 36 of `[0-9a-f-]`, or `v:` and 32 hex.
pub fn journal_valid_owner(owner: &str) -> bool {
    if let Some(rest) = owner.strip_prefix("u:") {
        rest.len() == 36 && rest.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c) || c == b'-')
    } else if let Some(rest) = owner.strip_prefix("v:") {
        rest.len() == 32 && rest.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    } else {
        false
    }
}

/// `pjFile($owner)` (which also creates the journal directory).
pub fn journal_file(ctx: &Ctx, owner: &str) -> PathBuf {
    let dir = ctx.env.app_dir.join("data_storage/platform-journal");
    mkdir_0700(&dir);
    dir.join(format!("{}.jsonl", sha256_hex(owner.as_bytes())))
}

/// `pjEntries($owner)['entries']` (the head is the last entry's seq/hash): `Php` with the shared store.
pub fn journal_entries(ctx: &Ctx, owner: &str) -> Step<Vec<Value>> {
    if !journal_valid_owner(owner) {
        return Step::Go(Vec::new());
    }
    if super::env::shared_kv_enabled() {
        return Step::Php;
    }
    let file = journal_file(ctx, owner);
    let raw = if file.is_file() { std::fs::read(&file).unwrap_or_default() } else { Vec::new() };
    Step::Go(
        raw.split(|b| *b == b'\n')
            .filter(|l| !l.is_empty() && *l != b"0") // array_filter drops "" and "0"
            .filter_map(|l| serde_json::from_slice::<Value>(l).ok())
            .filter(|v| v.is_object() || v.is_array())
            .collect(),
    )
}

/// `pjMacKey()`: `hash_hkdf('sha256', mldsaAccessSecret(), 32, 'hashcod-journal-v1')`.
fn journal_mac_key(ctx: &Ctx) -> Step<[u8; 32]> {
    let secret = step!(auth::access_secret(&ctx.env));
    // HKDF-Extract with an empty salt (HashLen zero bytes), then one block of Expand.
    let mut extract = Hmac::<Sha256>::new_from_slice(&[0u8; 32]).expect("any key length works");
    extract.update(secret.key());
    let prk = extract.finalize().into_bytes();
    let mut expand = Hmac::<Sha256>::new_from_slice(&prk).expect("any key length works");
    expand.update(b"hashcod-journal-v1");
    expand.update(&[1]);
    Step::Go(expand.finalize().into_bytes().into())
}

/// `strval()` of a journal field; `None` for a float PHP would print with its own precision rules (never in entries
/// PHP wrote).
fn strval(v: Option<&Value>) -> Option<String> {
    Some(match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => String::new(),
        Some(Value::Bool(true)) => "1".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => match n.as_i64() {
            Some(i) => i.to_string(),
            None => {
                let f = n.as_f64()?;
                if f.fract() == 0.0 && f.abs() < 1e15 { format!("{f:.0}") } else { return None }
            }
        },
        Some(Value::Array(_)) | Some(Value::Object(_)) => "Array".into(),
    })
}

/// `pjSign($entry, $prev)` with the key from `journal_mac_key`; `None` where `strval` is not reproduced.
pub fn journal_sign_with(key: &[u8; 32], entry: &Value, prev: &str) -> Option<String> {
    let usd = number_format(php_floatval(entry.get("usd").unwrap_or(&Value::Null)), 2, ".", "");
    let fields = [strval(entry.get("seq"))?, strval(entry.get("t"))?, strval(entry.get("kind"))?, strval(entry.get("label"))?, usd, prev.to_string()];
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("any key length works");
    mac.update(fields.join("\x1f").as_bytes());
    Some(mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect())
}

/// `pjSign($entry, $prev)`.
pub fn journal_sign(ctx: &Ctx, entry: &Value, prev: &str) -> Step<Option<String>> {
    let key = step!(journal_mac_key(ctx));
    Step::Go(journal_sign_with(&key, entry, prev))
}

/* ---------------------------------------------------------------- debt ---------------------------------------------------------------- */

/// `raasDebtChargesFrom($entries)`: `[(t, usd)]`. `Php` for an entry whose signature input PHP builds in a way not
/// reproduced here.
pub fn charges_from(ctx: &Ctx, entries: &[Value]) -> Step<Vec<(i64, f64)>> {
    let mut key = None;
    let mut out = Vec::new();
    for e in entries {
        if !(e.is_object() || e.is_array()) || e.get("kind").and_then(Value::as_str) != Some("raas") {
            continue;
        }
        let Some(t) = e.get("t").and_then(Value::as_i64).filter(|t| *t >= FROM) else { continue };
        let Some(hash) = e.get("hash").and_then(Value::as_str) else { continue };
        let k = match key {
            Some(k) => k,
            None => *key.insert(step!(journal_mac_key(ctx))),
        };
        let Some(prev) = strval(e.get("prev")) else { return Step::Php };
        let Some(sig) = journal_sign_with(&k, e, &prev) else { return Step::Php };
        if sig != hash {
            continue; // altered: not charged
        }
        let usd = php_round(php_floatval(e.get("usd").unwrap_or(&Value::Null)), 2);
        if usd > 0.0 {
            out.push((t, usd));
        }
    }
    Step::Go(out)
}

/// `raasDebtCharges($uid)`.
pub fn charges(ctx: &Ctx, uid: &str) -> Step<Vec<(i64, f64)>> {
    if super::env::shared_kv_enabled() {
        return Step::Php;
    }
    let entries = step!(journal_entries(ctx, &format!("u:{}", uid.to_lowercase())));
    charges_from(ctx, &entries)
}

/// `raasDebtFile($uid)` (which also creates the directory).
pub fn payments_file(ctx: &Ctx, uid: &str) -> PathBuf {
    let dir = ctx.env.app_dir.join("data_storage/raas-debt");
    mkdir_0700(&dir);
    dir.join(format!("{}.json", sha256_hex(format!("u:{}", uid.to_lowercase()).as_bytes())))
}

/// `raasDebtPayments($uid)`: the recorded payments and adjustments (voided ones included, marked).
pub fn payments(ctx: &Ctx, uid: &str) -> Step<Vec<Value>> {
    if super::env::shared_kv_enabled() {
        return Step::Php;
    }
    let raw = if payments_file(ctx, uid).is_file() { std::fs::read(payments_file(ctx, uid)).ok() } else { None };
    let d = raw.filter(|r| !r.is_empty()).and_then(|r| serde_json::from_slice::<Value>(&r).ok());
    let list = match d.as_ref().and_then(|d| d.get("list")) {
        Some(Value::Array(a)) => a.clone(),
        Some(Value::Object(o)) => o.values().cloned().collect(),
        _ => Vec::new(),
    };
    Step::Go(list.into_iter().filter(|v| v.is_object() || v.is_array()).collect())
}

/// `gmdate('Y-m', $t)`.
fn month_of(t: i64) -> String {
    chrono::DateTime::from_timestamp(t, 0).map(|d| d.format("%Y-%m").to_string()).unwrap_or_default()
}

/// `gmmktime(0, 0, 0, $month, $day, $year)` with PHP's month overflow.
fn gmmktime(year: i64, month: i64, day: i64) -> i64 {
    let m0 = month - 1;
    let (y, m) = (year + m0.div_euclid(12), m0.rem_euclid(12) + 1);
    let first = chrono::NaiveDate::from_ymd_opt(y as i32, m as u32, 1).expect("valid date");
    first.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp() + (day - 1) * 86400
}

/// `raasDebtDueAt($month)`: 23:59:59 (Dominican time) of the due day, for the debt born in `month` («YYYY-MM»).
pub fn due_at(month: &str) -> i64 {
    let (y, m) = month.split_once('-').unwrap_or((month, "0"));
    let (y, m) = (y.parse::<i64>().unwrap_or(0), m.parse::<i64>().unwrap_or(0));
    gmmktime(y, m + 1, DUE_DAY as i64 + 1) - TZ_OFFSET - 1
}

/// `raasDebtCompute($charges, $payments, $now)`: the full status array, as JSON (PHP's keys and order).
pub fn compute(charges: &[(i64, f64)], payments: &[Value], now: i64) -> Value {
    let current = month_of(now);
    let mut months: std::collections::BTreeMap<String, f64> = std::collections::BTreeMap::new();
    for (t, usd) in charges {
        let mo = month_of(*t);
        let prev = months.get(&mo).copied().unwrap_or(0.0);
        months.insert(mo, php_round(prev + usd, 2));
    }
    let mut paid = 0.0;
    for p in payments {
        if php_empty(p.get("voided")) {
            paid += php_floatval(p.get("usd").unwrap_or(&Value::Null));
        }
    }
    let paid = php_round(paid, 2);
    let closed: Vec<(&String, f64)> = months.iter().filter(|(mo, _)| mo.as_str() < current.as_str()).map(|(m, u)| (m, *u)).collect();
    let charged = php_round(closed.iter().fold(0.0, |acc, (_, u)| acc + u), 2);
    let balance = php_round(charged - paid, 2);
    let mut debt_month: Option<String> = None;
    let mut cum = 0.0;
    for (mo, usd) in &closed {
        cum += usd;
        if php_round(cum - paid, 2) >= MIN_USD {
            debt_month = Some((*mo).clone());
            break;
        }
    }
    let (mut state, mut due, mut retention) = ("clear", None, None);
    if debt_month.is_some() && balance >= MIN_USD {
        let d = due_at(debt_month.as_deref().unwrap());
        due = Some(d);
        state = if now > d { "blocked" } else { "due" };
        retention = Some(d + RETENTION_DAYS * 86400);
    } else {
        debt_month = None;
    }
    let list: Vec<Value> = months.iter().rev().map(|(mo, usd)| json!({"month": mo, "usd": num(*usd), "closed": mo.as_str() < current.as_str()})).collect();
    json!({
        "state": state,
        "balanceUsd": num(php_max(0.0, balance)),
        "creditUsd": num(php_max(0.0, -balance)),
        "chargedUsd": num(charged),
        "paidUsd": num(paid),
        "openMonth": current,
        "openUsd": num(php_round(months.get(&current).copied().unwrap_or(0.0), 2)),
        "debtMonth": debt_month,
        "dueAt": due,
        "blockedAt": if state == "blocked" { due.map(|d| d + 1) } else { None },
        "retentionEndsAt": retention,
        "retentionOver": state == "blocked" && now >= retention.unwrap_or(0),
        "minUsd": num(MIN_USD),
        "months": list,
    })
}

/// `raasDebtStatus($uid, $now)`: `Go(None)` when the account id is not valid; otherwise the status plus `ref` (PHP's
/// file cache, when it has one, as PHP reads it; else computed: PHP's `until`, only read by its cache, is left out).
pub fn status(ctx: &Ctx, uid: &str, now: i64) -> Step<Option<Value>> {
    if !valid_uid(&uid.to_lowercase()) {
        return Step::Go(None);
    }
    if super::security::shared_state_configured() {
        return Step::Php; // the cached status lives in Redis, shared with PHP
    }
    if let Some(cached) = super::gates::l8_cache_file_get(ctx, &format!("raas-debt:v1:{}", uid.to_lowercase())) {
        if cached.is_object() && cached.get("state").is_some_and(|s| !s.is_null()) && super::gates::php_intval(cached.get("until").unwrap_or(&Value::Null)) > now {
            return Step::Go(Some(cached));
        }
    }
    let charges = step!(charges(ctx, uid));
    let payments = step!(payments(ctx, uid));
    let mut status = compute(&charges, &payments, now);
    status.as_object_mut().unwrap().insert("ref".into(), json!(reference(uid)));
    Step::Go(Some(status))
}

/// `raasDebtSessionUid()`: the signed-in account of this request (not an invited guest), lower case.
pub fn session_uid(ctx: &Ctx) -> Step<Option<String>> {
    Step::Go(step!(auth::auth_session(ctx)).filter(|s| s.guest_until == 0).map(|s| s.uid.to_lowercase()))
}

fn balance(status: &Value) -> f64 {
    status.get("balanceUsd").and_then(Value::as_f64).unwrap_or(0.0)
}

/// `raasDebtPayUrl($status)`.
pub fn pay_url(status: &Value) -> String {
    let text = format!(
        "Hola DIKTATCART. Quiero pagar mi saldo RaaS de US${}. Referencia de cuenta: {}.",
        number_format(balance(status), 2, ".", ","),
        status.get("ref").and_then(Value::as_str).unwrap_or("")
    );
    format!("https://wa.me/{WHATSAPP}?text={}", rawurlencode(&text))
}

/// `raasDebtPublic($status)`: what the person sees.
pub fn public_view(status: Option<&Value>) -> Value {
    let Some(status) = status else { return json!({"ok": true, "account": false, "state": "clear"}) };
    let mut out = Map::new();
    out.insert("ok".into(), json!(true));
    out.insert("account".into(), json!(true));
    for k in ["state", "balanceUsd", "creditUsd", "openMonth", "openUsd", "debtMonth", "dueAt", "blockedAt", "retentionEndsAt", "minUsd", "ref"] {
        if let Some(v) = status.get(k) {
            out.insert(k.into(), v.clone());
        }
    }
    if status.get("state").and_then(Value::as_str) != Some("clear") {
        out.insert("payUrl".into(), json!(pay_url(status)));
    }
    out.insert("policyUrl".into(), json!("/privacy#politica-raas"));
    Value::Object(out)
}

/// `raasDebtMessage($status, $download)`.
pub fn message(status: &Value, download: bool) -> String {
    let usd = format!("US${}", number_format(balance(status), 2, ".", ","));
    if status.get("state").and_then(Value::as_str) == Some("blocked") {
        return format!("Tu cuenta está bloqueada por un saldo RaaS pendiente de {usd}. Tus archivos están retenidos y vuelven al pagar.");
    }
    if download {
        format!("No puedes descargar nada mientras tengas un saldo RaaS pendiente de {usd}. Paga para volver a descargar.")
    } else {
        format!("Tienes un saldo RaaS pendiente de {usd}.")
    }
}

/// `raasDebtDeny($status, $code, $download)`: 403 on top of the headers sent so far.
pub fn deny(mut base: Reply, status: &Value, code: &str, download: bool) -> Reply {
    base.status = 403;
    base.header("Content-Type", "application/json; charset=utf-8");
    base.header("Cache-Control", "no-store, private");
    base.remove_header("Content-Disposition");
    base.body = crate::seal::php_json_unicode(&json!({"ok": false, "code": code, "error": message(status, download), "debt": public_view(Some(status))}));
    base
}

fn state_of(status: &Value) -> &str {
    status.get("state").and_then(Value::as_str).unwrap_or("")
}

/// `raasDebtNoDownload($uid)`: with any debt nothing is downloaded. `uid`: the account when the route does not use the
/// browser session.
pub fn no_download(ctx: &mut Ctx, uid: Option<&str>) -> Step<()> {
    let uid = match uid {
        Some(u) => u.to_string(),
        None => match step!(session_uid(ctx)) {
            Some(u) => u,
            None => return Step::Go(()),
        },
    };
    let Some(status) = step!(status(ctx, &uid, now())) else { return Step::Go(()) };
    if state_of(&status) != "clear" {
        let code = if state_of(&status) == "blocked" { "account_blocked" } else { "debt_download_blocked" };
        return Step::Halt(deny(std::mem::take(&mut ctx.out), &status, code, true));
    }
    Step::Go(())
}

/// `raasDebtNotBlocked($uid)`: with the account blocked nothing that uses it answers.
pub fn not_blocked(ctx: &mut Ctx, uid: Option<&str>) -> Step<()> {
    let uid = match uid {
        Some(u) => u.to_string(),
        None => match step!(session_uid(ctx)) {
            Some(u) => u,
            None => return Step::Go(()),
        },
    };
    let Some(status) = step!(status(ctx, &uid, now())) else { return Step::Go(()) };
    if state_of(&status) == "blocked" {
        return Step::Halt(deny(std::mem::take(&mut ctx.out), &status, "account_blocked", false));
    }
    Step::Go(())
}

/// `raasDebtGatePath($path)`: whether the router gate applies to this path.
pub fn gate_path(path: &str) -> bool {
    let rest = match path.strip_prefix('/') {
        Some(r) => r,
        None => return false,
    };
    let matches = rest.starts_with("api/")
        || rest.starts_with("hashcod-workspace")
        || rest.starts_with("hashcod-file-vault")
        || rest.starts_with("hashcod-sync.php")
        || rest.starts_with("toolbox-secure.php")
        || rest == "jupyter"
        || rest.starts_with("jupyter/")
        || rest == "skills-editor"
        || rest == "cloud-services"
        || rest.starts_with("cloud-services/");
    if !matches {
        return false;
    }
    const OPEN: [&str; 19] = [
        "/api/vpn-gate", "/api/platform-auth", "/api/platform-period", "/api/policy-consent", "/api/raas-debt", "/api/platform-raas", "/api/platform-visits",
        "/api/platform-journal", "/api/platform-peak", "/api/speedtest", "/api/pro/cedula", "/api/code-access", "/api/mldsa-access", "/api/pqc-actions",
        "/api/cloudflare/turnstile/config", "/api/public/overview", "/api/constancia/ledger-head", "/api/neural/webhook", "/api/files-cli",
    ];
    if OPEN.contains(&path) {
        return false;
    }
    !["/api/admin-device/", "/api/admin/", "/api/constancia/public/", "/api/nodes"].iter().any(|p| path.starts_with(p))
}

/// `raasDebtRouterGate($path)`: a blocked account's request is cut (JSON for the API and the controllers, a 303 back
/// to the platform for pages).
pub fn router_gate(ctx: &mut Ctx, path: &str) -> Step<()> {
    if !gate_path(path) {
        return Step::Go(());
    }
    let Some(uid) = step!(session_uid(ctx)) else { return Step::Go(()) };
    let Some(status) = step!(status(ctx, &uid, now())) else { return Step::Go(()) };
    if state_of(&status) != "blocked" {
        return Step::Go(());
    }
    if path.starts_with("/api/") || path.starts_with("/hashcod-") || path.starts_with("/toolbox-") {
        return Step::Halt(deny(std::mem::take(&mut ctx.out), &status, "account_blocked", false));
    }
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 303;
    r.header("Location", "/");
    r.header("Cache-Control", "no-store, private");
    Step::Halt(r)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn due_dates() {
        // 2026-12 → due 2027-01-15 23:59:59 at UTC−4 = 2027-01-16 03:59:59 UTC.
        assert_eq!(due_at("2026-12"), 1800071999); // php: gmmktime(0,0,0,13,16,2026) + 4*3600 - 1
        assert_eq!(chrono::DateTime::from_timestamp(due_at("2026-12"), 0).unwrap().to_rfc3339(), "2027-01-16T03:59:59+00:00");
        assert_eq!(chrono::DateTime::from_timestamp(due_at("2027-01"), 0).unwrap().to_rfc3339(), "2027-02-16T03:59:59+00:00");
    }

    #[test]
    fn compute_states() {
        let dec = 1796342400 + 86400; // 2026-12-05
        let charges = vec![(dec, 0.6), (dec + 10, 0.6)];
        // In December: open month, nothing closed.
        let s = compute(&charges, &[], dec + 100);
        assert_eq!(s["state"], "clear");
        assert_eq!(s["openUsd"], json!(1.2));
        // February 2027: the December debt is overdue.
        let feb = 1801440000;
        let s = compute(&charges, &[], feb);
        assert_eq!(s["state"], "blocked");
        assert_eq!(s["balanceUsd"], json!(1.2));
        assert_eq!(s["debtMonth"], "2026-12");
        // Paid: clear again, with credit.
        let s = compute(&charges, &[json!({"usd": 2.0}), json!({"usd": 50, "voided": {"at": 1}})], feb);
        assert_eq!(s["state"], "clear");
        assert_eq!(s["creditUsd"], json!(0.8));
        assert_eq!(serde_json::to_string(&s["balanceUsd"]).unwrap(), "0");
    }

    #[test]
    fn gate_paths() {
        assert!(gate_path("/api/toolbook"));
        assert!(gate_path("/jupyter"));
        assert!(gate_path("/hashcod-sync.php"));
        assert!(!gate_path("/api/raas-debt"));
        assert!(!gate_path("/api/nodesx"));
        assert!(!gate_path("/jupyterx"));
        assert!(!gate_path("/"));
    }
}
