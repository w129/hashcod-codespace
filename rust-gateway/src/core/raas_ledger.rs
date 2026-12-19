//! The account ledger behind RaaS charges, moved from `platform-journal-lib.php` (the parts that write and read the daily
//! journal's file and sign its records) and `raas-debt-lib.php` (the debt state computed from the signed charges and the
//! payments the administrator records, and what `GET /api/raas-debt` shows).
//!
//! Names here are the ledger's own (`journal_*`, `debt_*`): the debt *gate* of router.php (`raasDebtRouterGate`,
//! `raasDebtNotBlocked`) is ported separately (core/raas_debt.rs) and reads the same files the same way.
//!
//! Only the file stores are reproduced (`data_storage/platform-journal/<sha256(owner)>.jsonl`,
//! `data_storage/raas-debt/<sha256("u:"+uid)>.json`); with the shared PostgreSQL store enabled everything answers
//! `Step::Php`. PHP keeps a computed debt state in its cache for up to five minutes (`l8CacheGet`, APCu in production),
//! which Rust cannot read: Rust always computes the state fresh, which is what PHP answers whenever its cache is empty
//! (payments clear it, and it never outlives a month's close or a due date).

use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use super::raas_php::{self as php, fl, Locked};
use super::{auth, Ctx, Step};
use crate::step;

/* ------------------------------------------------------------ journal ------------------------------------------------------------ */

/// `pjValidOwner($owner)`: `u:` + 36 of `[0-9a-f-]`, or `v:` + 32 hex.
pub fn journal_valid_owner(owner: &str) -> bool {
    if let Some(rest) = owner.strip_prefix("u:") {
        return rest.len() == 36 && rest.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'-');
    }
    if let Some(rest) = owner.strip_prefix("v:") {
        return rest.len() == 32 && rest.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    }
    false
}

/// `pjOwner()`: the signed-in account (`u:<uid>`), or this browser (`v:<visitor>`, which may set the visitor cookie).
pub fn journal_owner(ctx: &mut Ctx) -> Step<String> {
    if let Some(s) = step!(auth::auth_session(ctx)) {
        if s.guest_until == 0 {
            return Step::Go(format!("u:{}", s.uid.to_ascii_lowercase()));
        }
    }
    Step::Go(format!("v:{}", step!(auth::visitor_id(ctx))))
}

/// `pjFile($owner)` (creates the directory, 0700).
fn journal_file(app: &Path, owner: &str) -> PathBuf {
    let dir = app.join("data_storage/platform-journal");
    php::mkdir_0700(&dir);
    dir.join(format!("{}.jsonl", php::sha256_hex(owner.as_bytes())))
}

/// `pjMacKey()`.
fn journal_mac_key(access_key: &[u8; 32]) -> [u8; 32] {
    php::hkdf32(access_key, "hashcod-journal-v1")
}

/// PHP's `strval()` of a record field as `pjSign` reads it; `None` where it is not reproduced (arrays, floats).
fn strval(v: Option<&Value>) -> Option<String> {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => Some(String::new()),
        Some(Value::Bool(true)) => Some("1".into()),
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Number(n)) => n.as_i64().map(|i| i.to_string()),
        _ => None,
    }
}

/// `pjSign($entry, $prev)`; `None` where a field could not be written as PHP would.
fn journal_sign(key: &[u8; 32], entry: &Value, prev: &str) -> Step<Option<String>> {
    let usd = step!(php::float_cast(entry.get("usd")));
    let fields = [strval(entry.get("seq")), strval(entry.get("t")), strval(entry.get("kind")), strval(entry.get("label"))];
    let mut parts: Vec<String> = Vec::new();
    for f in fields {
        match f {
            Some(s) => parts.push(s),
            None => return Step::Go(None),
        }
    }
    parts.push(php::number_format(usd, 2, ".", ""));
    parts.push(prev.to_string());
    Step::Go(Some(php::hex(&php::hmac_sha256(&journal_mac_key(key), parts.join("\x1f").as_bytes()))))
}

/// `pjSign($e, $prev)` for callers outside this module (`None` where a field is not reproduced).
pub fn journal_signature(access_key: &[u8; 32], entry: &Value, prev: &str) -> Step<Option<String>> {
    journal_sign(access_key, entry, prev)
}

/// The next record of an owner's chain, held under the journal file's lock: `pjAppend($owner, $kind, $label, $usd)`
/// without `$once`, in the file store, split in two so that everything that could send the request to PHP is decided
/// (`prepare`) before the charge it records is written elsewhere, and the record itself (`append`) cannot fail.
pub struct JournalSlot {
    fh: Locked,
    key: [u8; 32],
    seq: i64,
    prev: String,
}

impl JournalSlot {
    /// `None` where PHP writes nothing (an invalid owner, a file it cannot open); `Php` where PHP's reading of the last
    /// record is not reproduced, or the shared store holds the journal.
    pub fn prepare(app: &Path, access_key: &[u8; 32], owner: &str) -> Step<Option<JournalSlot>> {
        if !journal_valid_owner(owner) {
            return Step::Go(None);
        }
        if super::env::shared_kv_enabled() {
            return Step::Php;
        }
        let Ok(mut fh) = Locked::open(&journal_file(app, owner)) else { return Step::Go(None) };
        let raw = fh.read_all();
        let last = match php::lines(&raw).last() {
            Some(line) => step!(php::decode(line)),
            None => None,
        };
        let (seq, prev) = match &last {
            Some(v) if php::is_array(Some(v)) => {
                let seq = match php::get(Some(v), "seq") {
                    None | Some(Value::Null) => 0,
                    Some(s) => match php::as_int(Some(s)) {
                        Some(i) => i,
                        None => return Step::Php,
                    },
                };
                let prev = match php::get(Some(v), "hash") {
                    None | Some(Value::Null) => "0".repeat(64),
                    Some(Value::String(h)) => h.clone(),
                    Some(_) => return Step::Php,
                };
                (seq, prev)
            }
            _ => (0, "0".repeat(64)),
        };
        let Some(seq) = seq.checked_add(1) else { return Step::Php };
        Step::Go(Some(JournalSlot { fh, key: *access_key, seq, prev }))
    }

    /// Writes the record (`pjMake` + the JSONL line) and releases the lock.
    pub fn append(mut self, kind: &str, label: &str, usd: f64) {
        if !["visit", "raas", "upload"].contains(&kind) {
            return;
        }
        let label: String = label.chars().take(160).collect();
        let usd = php::round(usd, 2);
        let mut entry = json!({"seq": self.seq, "t": auth::now(), "kind": kind, "label": label, "usd": fl(usd), "prev": self.prev});
        let fields = [self.seq.to_string(), entry["t"].to_string(), kind.to_string(), label, php::number_format(usd, 2, ".", ""), self.prev.clone()];
        entry["hash"] = json!(php::hex(&php::hmac_sha256(&journal_mac_key(&self.key), fields.join("\x1f").as_bytes())));
        let mut line = php::encode(&entry, php::UNICODE_SLASHES);
        line.push('\n');
        self.fh.append(line.as_bytes());
    }
}

/// `pjEntries($owner)['entries']` in the file store: every record that decodes as an array, in order.
pub fn journal_entries(app: &Path, owner: &str) -> Step<Vec<Value>> {
    if !journal_valid_owner(owner) {
        return Step::Go(Vec::new());
    }
    if super::env::shared_kv_enabled() {
        return Step::Php;
    }
    let file = journal_file(app, owner);
    let raw = if file.is_file() { std::fs::read(&file).unwrap_or_default() } else { Vec::new() };
    let mut out = Vec::new();
    for line in php::lines(&raw) {
        if let Some(v) = step!(php::decode(line)) {
            if v.is_object() || v.is_array() {
                out.push(v);
            }
        }
    }
    Step::Go(out)
}

/* ------------------------------------------------------------ RaaS debt ------------------------------------------------------------ */

/// `RAAS_DEBT_FROM`: 2026-12-04 00:00 UTC.
pub const DEBT_FROM: i64 = 1_796_342_400;
/// `RAAS_DEBT_MIN`.
pub const DEBT_MIN: f64 = 1.00;
const DEBT_DUE_DAY: i64 = 15;
const DEBT_TZ_OFFSET: i64 = -4 * 3600;
const DEBT_RETENTION_DAYS: i64 = 90;
const DEBT_WHATSAPP: &str = "18294721257";

/// `raasDebtNow()`.
pub fn debt_now() -> Step<i64> {
    let clock = php::getenv("HASHCOD_RAAS_DEBT_CLOCK");
    if !clock.is_empty() && clock.bytes().all(|b| b.is_ascii_digit()) {
        return match clock.parse::<i64>() {
            Ok(t) if t <= 253_402_300_799 => Step::Go(t),
            _ => Step::Php,
        };
    }
    Step::Go(auth::now())
}

/// `raasDebtValidUid($uid)`.
pub fn debt_valid_uid(uid: &str) -> bool {
    let b = uid.as_bytes();
    b.len() == 36 && b.iter().enumerate().all(|(i, &c)| if [8, 13, 18, 23].contains(&i) { c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(&c) })
}

/// `raasDebtRef($uid)`.
pub fn debt_ref(uid: &str) -> String {
    format!("HC-{}", php::sha256_hex(format!("raas-ref:{}", uid.to_ascii_lowercase()).as_bytes())[..8].to_ascii_uppercase())
}

/// `raasDebtSessionUid()`: the signed-in account of this request, never a guest's.
pub fn debt_session_uid(ctx: &Ctx) -> Step<Option<String>> {
    Step::Go(step!(auth::auth_session(ctx)).filter(|s| s.guest_until == 0).map(|s| s.uid.to_ascii_lowercase()))
}

/// `raasDebtChargesFrom($entries)`: the signed RaaS charges since the policy took effect, `(t, usd)`.
pub fn debt_charges_from(access_key: &[u8; 32], entries: &[Value]) -> Step<Vec<(i64, f64)>> {
    let mut out = Vec::new();
    for e in entries {
        if !e.is_object() || e.get("kind").and_then(Value::as_str) != Some("raas") {
            continue;
        }
        let Some(t) = php::as_int(e.get("t")) else { continue };
        if t < DEBT_FROM {
            continue;
        }
        let Some(hash) = e.get("hash").and_then(Value::as_str) else { continue };
        let prev = match e.get("prev") {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(p)) => p.clone(),
            Some(_) => return Step::Php,
        };
        let Some(sig) = step!(journal_sign(access_key, e, &prev)) else { return Step::Php };
        if !php::hash_equals(&sig, hash) {
            continue;
        }
        let usd = php::round(step!(php::float_cast(e.get("usd"))), 2);
        if usd > 0.0 {
            out.push((t, usd));
        }
    }
    Step::Go(out)
}

/// `raasDebtFile($uid)` (creates `data_storage/raas-debt`, 0700).
fn debt_file(app: &Path, uid: &str) -> PathBuf {
    let dir = app.join("data_storage/raas-debt");
    php::mkdir_0700(&dir);
    dir.join(format!("{}.json", php::sha256_hex(format!("u:{}", uid.to_ascii_lowercase()).as_bytes())))
}

/// `raasDebtPayments($uid)`: the recorded payments and adjustments (voided ones included, marked).
pub fn debt_payments(app: &Path, uid: &str) -> Step<Vec<Value>> {
    if super::env::shared_kv_enabled() {
        return Step::Php;
    }
    let file = debt_file(app, uid);
    let raw = if file.is_file() { Some(std::fs::read(&file).unwrap_or_default()) } else { None };
    let doc = match raw {
        Some(r) if !r.is_empty() => step!(php::decode(&r)),
        _ => None,
    };
    let list = php::get(doc.as_ref(), "list").filter(|l| l.is_object() || l.is_array());
    Step::Go(list.map(|l| php::entries(l).into_iter().map(|(_, v)| v).filter(|v| v.is_object() || v.is_array()).cloned().collect()).unwrap_or_default())
}

/// `raasDebtDueAt($month)`: 11:59:59 p.m. (UTC−4) of the 15th of the month after `$month`.
pub fn debt_due_at(month: &str) -> i64 {
    let mut parts = month.split('-').map(|p| p.parse::<i64>().unwrap_or(0));
    let (y, m) = (parts.next().unwrap_or(0), parts.next().unwrap_or(0));
    php::gmmktime(y, m + 1, DEBT_DUE_DAY + 1) - DEBT_TZ_OFFSET - 1
}

/// `raasDebtCompute($charges, $payments, $now)` (the payments as stored).
pub fn debt_compute(charges: &[(i64, f64)], payments: &[Value], now: i64) -> Step<Map<String, Value>> {
    let Some(current) = php::gm_month(now) else { return Step::Php };
    let mut months: Vec<(String, f64)> = Vec::new();
    for (t, usd) in charges {
        let Some(mo) = php::gm_month(*t) else { return Step::Php };
        match months.iter_mut().find(|m| m.0 == mo) {
            Some(m) => m.1 = php::round(m.1 + usd, 2),
            None => months.push((mo, php::round(0.0 + usd, 2))),
        }
    }
    months.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    let mut paid = 0.0;
    for p in payments {
        if php::empty(php::get(Some(p), "voided")) {
            paid += step!(php::float_cast(php::get(Some(p), "usd")));
        }
    }
    let paid = php::round(paid, 2);
    let closed: Vec<&(String, f64)> = months.iter().filter(|m| m.0 < current).collect();
    let charged = php::round(closed.iter().fold(0.0, |acc, m| acc + m.1), 2);
    let balance = php::round(charged - paid, 2);
    let mut debt_month: Option<String> = None;
    let mut cum = 0.0;
    for (mo, usd) in &closed {
        cum += usd;
        if php::round(cum - paid, 2) >= DEBT_MIN {
            debt_month = Some(mo.clone());
            break;
        }
    }
    let (mut state, mut due_at, mut retention_ends_at) = ("clear", None, None);
    match &debt_month {
        Some(mo) if balance >= DEBT_MIN => {
            let due = debt_due_at(mo);
            state = if now > due { "blocked" } else { "due" };
            due_at = Some(due);
            retention_ends_at = Some(due + DEBT_RETENTION_DAYS * 86400);
        }
        _ => debt_month = None,
    }
    let max0 = |v: f64| if v > 0.0 { v } else { 0.0 };
    let list: Vec<Value> = months.iter().rev().map(|(mo, usd)| json!({"month": mo, "usd": fl(*usd), "closed": *mo < current})).collect();
    let open_usd = months.iter().find(|m| m.0 == current).map(|m| php::round(m.1, 2)).unwrap_or(0.0);
    let mut out = Map::new();
    out.insert("state".into(), json!(state));
    out.insert("balanceUsd".into(), fl(max0(balance)));
    out.insert("creditUsd".into(), fl(max0(-balance)));
    out.insert("chargedUsd".into(), fl(charged));
    out.insert("paidUsd".into(), fl(paid));
    out.insert("openMonth".into(), json!(current));
    out.insert("openUsd".into(), fl(open_usd));
    out.insert("debtMonth".into(), json!(debt_month));
    out.insert("dueAt".into(), json!(due_at));
    out.insert("blockedAt".into(), json!(if state == "blocked" { due_at.map(|d| d + 1) } else { None }));
    out.insert("retentionEndsAt".into(), json!(retention_ends_at));
    out.insert("retentionOver".into(), json!(state == "blocked" && now >= retention_ends_at.unwrap_or(0)));
    out.insert("minUsd".into(), fl(DEBT_MIN));
    out.insert("months".into(), Value::Array(list));
    Step::Go(out)
}

/// `raasDebtStatus($uid)` computed fresh (see the module note on PHP's cache), with its `ref`. `None` for an invalid uid.
pub fn debt_status(app: &Path, access_key: &[u8; 32], uid: &str) -> Step<Option<Map<String, Value>>> {
    if !debt_valid_uid(&uid.to_ascii_lowercase()) {
        return Step::Go(None);
    }
    if super::env::shared_kv_enabled() || super::security::shared_state_configured() {
        return Step::Php;
    }
    let now = step!(debt_now());
    let entries = step!(journal_entries(app, &format!("u:{}", uid.to_ascii_lowercase())));
    let charges = step!(debt_charges_from(access_key, &entries));
    let payments = step!(debt_payments(app, uid));
    let mut status = step!(debt_compute(&charges, &payments, now));
    status.insert("ref".into(), json!(debt_ref(uid)));
    Step::Go(Some(status))
}

/// `raasDebtPayUrl($status)`.
fn debt_pay_url(status: &Map<String, Value>) -> String {
    let balance = status.get("balanceUsd").and_then(Value::as_f64).unwrap_or(0.0);
    let reference = status.get("ref").and_then(Value::as_str).unwrap_or("");
    let text = format!("Hola DIKTATCART. Quiero pagar mi saldo RaaS de US${}. Referencia de cuenta: {reference}.", php::number_format(balance, 2, ".", ","));
    format!("https://wa.me/{DEBT_WHATSAPP}?text={}", auth::raw_url_encode(&text))
}

/// `raasDebtPublic($status)`: what the account sees.
pub fn debt_public(status: Option<&Map<String, Value>>) -> Value {
    let Some(status) = status else { return json!({"ok": true, "account": false, "state": "clear"}) };
    let mut out = Map::new();
    out.insert("ok".into(), json!(true));
    out.insert("account".into(), json!(true));
    for key in ["state", "balanceUsd", "creditUsd", "openMonth", "openUsd", "debtMonth", "dueAt", "blockedAt", "retentionEndsAt", "minUsd", "ref"] {
        if let Some(v) = status.get(key) {
            out.insert(key.into(), v.clone());
        }
    }
    if status.get("state").and_then(Value::as_str) != Some("clear") {
        out.insert("payUrl".into(), json!(debt_pay_url(status)));
    }
    out.insert("policyUrl".into(), json!("/privacy#politica-raas"));
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn due_dates() {
        // php: gmmktime(0,0,0,13,16,2026) + 14400 - 1
        assert_eq!(debt_due_at("2026-12"), 1_800_057_600 + 14_400 - 1);
        assert_eq!(debt_due_at("2027-01"), php::gmmktime(2027, 2, 16) + 14_399);
    }

    #[test]
    fn compute_states() {
        let dec = DEBT_FROM + 86400; // 2026-12-05
        let jan = 1_798_761_600 + 86400; // 2027-01-02
        let charges = vec![(dec, 0.6), (dec + 10, 0.5)];
        let Step::Go(s) = debt_compute(&charges, &[], dec + 100) else { panic!() };
        assert_eq!(s["state"], "clear");
        assert_eq!(s["openUsd"], fl(1.1));
        let Step::Go(s) = debt_compute(&charges, &[], jan) else { panic!() };
        assert_eq!(s["state"], "due");
        assert_eq!(s["debtMonth"], "2026-12");
        let Step::Go(s) = debt_compute(&charges, &[], debt_due_at("2026-12") + 1) else { panic!() };
        assert_eq!(s["state"], "blocked");
        let paid = vec![json!({"usd": 1.1, "kind": "pago"})];
        let Step::Go(s) = debt_compute(&charges, &paid, jan) else { panic!() };
        assert_eq!(s["state"], "clear");
        let voided = vec![json!({"usd": 1.1, "voided": {"at": 1}})];
        let Step::Go(s) = debt_compute(&charges, &voided, jan) else { panic!() };
        assert_eq!(s["state"], "due");
    }

    #[test]
    fn owners() {
        assert!(journal_valid_owner("u:0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b"));
        assert!(journal_valid_owner("v:00112233445566778899aabbccddeeff"));
        assert!(!journal_valid_owner("v:00112233445566778899AABBCCDDEEFF"));
        assert_eq!(debt_ref("0B6F1C2E-3a4d-4e5f-8a9b-0c1d2e3f4a5b"), debt_ref("0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b"));
    }
}
