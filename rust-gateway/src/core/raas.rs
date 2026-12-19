//! RaaS pay-per-use pricing, moved from `platform-raas-lib.php` (and the one check it borrows from `platform-peak-lib.php`):
//! the catalog with the administrator's prices, each visitor's (or account's) monthly counters, the month's summary, the
//! monthly spending limit («Tu límite») and the buckets of the signed-in account.
//!
//! Only the configuration without shared stores is reproduced: the counters, prices and limits live in files under
//! `data_storage/platform-raas/`, read and written with the same paths, formats and `flock` as PHP. With Redis
//! (`sharedStateConfigured`) or the shared PostgreSQL store (`sharedKvEnabled`) configured, every function answers
//! `Step::Php` before touching anything (see `stores_reachable`).

use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use super::raas_php::{self as php, fl, Locked};
use super::{auth, Ctx, Step};
use crate::step;

/// `RAAS_MONTHS_KEPT`.
pub const MONTHS_KEPT: usize = 3;
/// `RAAS_ENTRY_WINDOW`.
pub const ENTRY_WINDOW: i64 = 3 * 3600;
/// `RAAS_BUDGET_MAX`.
pub const BUDGET_MAX: f64 = 9_999_999.99;
/// `RAAS_AVATARS`.
pub const AVATARS: [&str; 2] = ["original", "mujer"];

/// `raasDefaultCatalog()`: key, label, price in USD.
pub const DEFAULT_CATALOG: &[(&str, &str, f64)] = &[
    ("1-1", "Cuaderno de IA", 0.49), ("1-2", "Diagramas", 0.20), ("1-3", "Backend", 0.60), ("1-4", "drawDB", 0.20),
    ("2-1", "Empaquetador", 0.15), ("2-2", "Espacio de agentes", 0.49), ("2-3", "Hashcod Bash", 0.20), ("2-4", "Constructor visual", 0.45),
    ("3-1", "Escáner OCR", 0.20), ("3-2", "Hashcod Craft", 1.99), ("3-3", "Anatomy", 0.60), ("3-4", "OpenCode", 0.30),
    ("4-1", "OpenDesign", 0.55), ("4-2", "TwinDesk", 0.49), ("4-3", "Instalador APK", 0.10), ("4-4", "Sistema de Diseño", 0.20),
    ("5-1", "OpenFilm Studio", 1.49), ("5-2", "Enviar archivos", 0.40), ("5-3", "Mis servidores", 0.50),
    ("m-pdf", "Analizar PDF", 0.25), ("m-hin", "Fábrica de miniredes", 0.59), ("m-analysis", "Biblioteca de análisis", 0.15),
    ("m-apk", "ApkStart", 0.10), ("m-jupyter", "Jupyter MFA", 0.50), ("m-forms", "Formularios PSOT", 0.15),
    ("m-seal", "Constancias de activos", 0.60), ("m-cloudroom", "Cloudroom", 0.99), ("m-ubuntu", "Ubuntu Server", 0.45),
    ("m-mail", "Correo (Mailflare)", 0.40), ("m-sherlock", "Sherlock", 0.45), ("m-cloud-services", "Hashcod Cloud Services", 0.79),
    ("m-pdfcraft", "PdfCraft", 0.30),
    ("m-skills", "MCSI skill-creation", 0.60),
    ("psot-cert", "Certificado PSOT", 67.00),
];

/// `RAAS_LEGACY_PRICE_CENTS`.
const LEGACY_PRICE_CENTS: &[(&str, i64)] = &[
    ("1-1", 79), ("1-2", 39), ("1-3", 89), ("1-4", 29), ("2-1", 25), ("2-3", 29), ("2-4", 59), ("3-1", 29),
    ("3-2", 300), ("3-3", 79), ("3-4", 29), ("4-1", 59), ("4-3", 15), ("4-4", 29), ("5-1", 99), ("5-2", 19),
    ("5-3", 69), ("m-pdf", 35), ("m-hin", 89), ("m-analysis", 25), ("m-apk", 15), ("m-jupyter", 2000), ("m-forms", 20), ("m-seal", 99),
    ("m-cloudroom", 149), ("m-ubuntu", 59), ("m-mail", 15), ("m-sherlock", 59), ("m-cloud-services", 119), ("m-pdfcraft", 80), ("m-skills", 100),
];

/// `raasServerOnly()`.
pub const SERVER_ONLY: [&str; 2] = ["m-jupyter", "psot-cert"];

/// The RaaS stores are files here: neither Redis (`sharedStateConfigured`) nor the shared PostgreSQL store
/// (`sharedKvEnabled`) is configured. Otherwise the request belongs to PHP.
pub fn stores_reachable() -> bool {
    !super::security::shared_state_configured() && !super::env::shared_kv_enabled()
}

/// `raasDir()`: `data_storage/platform-raas`, created and chmod-ed 0700 every time PHP asks for it.
pub fn dir(app: &Path) -> PathBuf {
    let d = app.join("data_storage/platform-raas");
    php::mkdir_0700(&d);
    php::chmod_0700(&d);
    d
}

/// `raasCurrentMonth()`.
pub fn current_month() -> String {
    php::gm_month(auth::now()).unwrap_or_default()
}

/// The catalog in force for this request (`raasCatalog()`): the defaults with the administrator's prices
/// (`data_storage/platform-raas/prices.json`, read once per request like PHP's `raasPriceDoc`).
#[derive(Clone)]
pub struct Catalog {
    pub items: Vec<(&'static str, &'static str, f64)>,
}

impl Catalog {
    pub fn load(app: &Path) -> Step<Catalog> {
        if !stores_reachable() {
            return Step::Php;
        }
        let file = dir(app).join("prices.json");
        let raw = if file.is_file() { std::fs::read(&file).unwrap_or_default() } else { Vec::new() };
        let doc = if raw.is_empty() { None } else { step!(php::decode(&raw)) };
        let mut items: Vec<(&'static str, &'static str, f64)> = DEFAULT_CATALOG.to_vec();
        if let Some(prices) = php::get(doc.as_ref(), "prices").filter(|p| p.is_object() || p.is_array()) {
            for (key, cents) in php::entries(prices) {
                if let (Some(item), Some(c)) = (items.iter_mut().find(|i| i.0 == key), php::as_int(Some(cents))) {
                    if c >= 0 {
                        item.2 = php::int_div(c, 100);
                    }
                }
            }
        }
        Step::Go(Catalog { items })
    }
    pub fn label(&self, key: &str) -> Option<&'static str> {
        self.items.iter().find(|i| i.0 == key).map(|i| i.1)
    }
    /// `raasPrice($key)`.
    pub fn price(&self, key: &str) -> f64 {
        self.items.iter().find(|i| i.0 == key).map(|i| i.2).unwrap_or(0.0)
    }
    /// `raasCounterKey($button)`.
    pub fn counter_key(&self, button: &str) -> String {
        format!("{button}@{}", php::cents(self.price(button)))
    }
    /// A key `POST /api/platform-raas` may record: in the catalog and not charged by the server only.
    pub fn billable(&self, button: &str) -> bool {
        self.label(button).is_some() && !SERVER_ONLY.contains(&button)
    }
}

fn default_price(key: &str) -> f64 {
    DEFAULT_CATALOG.iter().find(|i| i.0 == key).map(|i| i.2).unwrap_or(0.0)
}

/// `/^([a-z0-9-]+)(?:@(\d{1,6}))?$/D` → (key, cents digits).
fn counter_parts(raw: &str) -> Option<(&str, Option<&str>)> {
    let (key, cents) = match raw.split_once('@') {
        Some((k, c)) => (k, Some(c)),
        None => (raw, None),
    };
    let key_ok = !key.is_empty() && key.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    let cents_ok = cents.is_none_or(|c| (1..=6).contains(&c.len()) && c.bytes().all(|b| b.is_ascii_digit()));
    (key_ok && cents_ok).then_some((key, cents))
}

/// `raasSummarize($byButton)`: the month's lines (one per tool and price), totals and the price list.
pub fn summarize(catalog: &Catalog, by_button: &[(String, i64)]) -> Step<Map<String, Value>> {
    // line key => (tool, cents, count), in first-seen order
    let mut lines: Vec<(String, &'static str, i64, i64)> = Vec::new();
    let mut total_clicks: i64 = 0;
    for (raw, count) in by_button {
        let Some((key, digits)) = counter_parts(raw) else { continue };
        let Some(&(tool, _, _)) = catalog.items.iter().find(|i| i.0 == key) else { continue };
        if *count <= 0 {
            continue;
        }
        let cents = match digits {
            Some(d) => d.parse::<i64>().unwrap_or(0),
            None => LEGACY_PRICE_CENTS.iter().find(|l| l.0 == tool).map(|l| l.1).unwrap_or_else(|| php::cents(default_price(tool))),
        };
        let Some(t) = total_clicks.checked_add(*count) else { return Step::Php };
        total_clicks = t;
        let line_key = format!("{tool}@{cents}");
        match lines.iter_mut().find(|l| l.0 == line_key) {
            Some(l) => {
                let Some(c) = l.3.checked_add(*count) else { return Step::Php };
                l.3 = c;
            }
            None => lines.push((line_key, tool, cents, *count)),
        }
    }
    let mut items: Vec<(Map<String, Value>, f64, i64)> = Vec::new();
    for (_, tool, cents, count) in &lines {
        let Some(product) = count.checked_mul(*cents) else { return Step::Php };
        let usd = if product % 100 == 0 { (product / 100) as f64 } else { php::round(product as f64 / 100.0, 2) };
        let mut item = Map::new();
        item.insert("key".into(), json!(tool));
        item.insert("label".into(), json!(catalog.label(tool).unwrap_or("")));
        item.insert("count".into(), json!(count));
        item.insert("price".into(), fl(php::int_div(*cents, 100)));
        item.insert("usd".into(), fl(usd));
        items.push((item, usd, *count));
    }
    // usort: usd, then count, both descending; PHP 8's sort is stable.
    items.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then(b.2.cmp(&a.2)));
    let total_usd = php::round(items.iter().fold(0.0, |acc, i| acc + i.1), 2);
    let mut prices = Map::new();
    for (key, label, price) in &catalog.items {
        let mut p = Map::new();
        p.insert("label".into(), json!(label));
        p.insert("price".into(), fl(*price));
        if *key == "m-jupyter" {
            p.insert("durationSeconds".into(), json!(ENTRY_WINDOW));
        }
        prices.insert((*key).into(), Value::Object(p));
    }
    let mut out = Map::new();
    out.insert("month".into(), json!(current_month()));
    out.insert("pricing".into(), json!("per-tool"));
    out.insert("prices".into(), Value::Object(prices));
    out.insert("items".into(), Value::Array(items.into_iter().map(|i| Value::Object(i.0)).collect()));
    out.insert("totalClicks".into(), json!(total_clicks));
    out.insert("totalUsd".into(), fl(total_usd));
    Step::Go(out)
}

/// `raasFile($id)`.
fn counter_file(app: &Path, id: &str) -> PathBuf {
    dir(app).join(format!("{id}.json"))
}

/// `raasFileCounts($id)`: this month's raw counters `{button: n}` of one bucket, `(int)`-cast as `raasReadMany` adds them.
fn file_counts(app: &Path, id: &str) -> Step<Vec<(String, i64)>> {
    let raw = std::fs::read(counter_file(app, id)).unwrap_or_default();
    let data = if raw.is_empty() { None } else { step!(php::decode(&raw)) };
    let month = current_month();
    let Some(counts) = php::get(data.as_ref(), &month).filter(|v| v.is_object() || v.is_array()) else { return Step::Go(Vec::new()) };
    let mut out = Vec::new();
    for (k, v) in php::entries(counts) {
        out.push((k, step!(php::int_cast(Some(v)))));
    }
    Step::Go(out)
}

/// `raasReadMany($ids)`: one summary over several buckets, counters added per key.
pub fn read_many(app: &Path, catalog: &Catalog, ids: &[String]) -> Step<Map<String, Value>> {
    if !stores_reachable() {
        return Step::Php;
    }
    let mut sum: Vec<(String, i64)> = Vec::new();
    let mut seen: Vec<&String> = Vec::new();
    for id in ids {
        if seen.contains(&id) {
            continue;
        }
        seen.push(id);
        for (k, n) in step!(file_counts(app, id)) {
            match sum.iter_mut().find(|s| s.0 == k) {
                Some(s) => {
                    let Some(t) = s.1.checked_add(n) else { return Step::Php };
                    s.1 = t;
                }
                None => sum.push((k, n)),
            }
        }
    }
    summarize(catalog, &sum)
}

/// `raasRecordClick($id, $button)` without Redis (`raasFileRecordClick`): one more use of `$button` at its current price
/// this month, keeping the last `RAAS_MONTHS_KEPT` months. Checks what it can before writing; `Php` for a counter file
/// PHP would read in a way that is not reproduced (months that are not plain strings, counters that are not plain).
pub fn record_click(app: &Path, catalog: &Catalog, id: &str, button: &str) -> Step<()> {
    if !stores_reachable() {
        return Step::Php;
    }
    let Ok(mut fh) = Locked::open(&counter_file(app, id)) else { return Step::Go(()) };
    let raw = fh.read_all();
    let decoded = if raw.is_empty() { None } else { step!(php::decode(&raw)) };
    let mut data: Map<String, Value> = match decoded {
        Some(Value::Object(m)) => m,
        Some(Value::Array(a)) if a.is_empty() => Map::new(),
        Some(Value::Array(_)) => return Step::Php,
        _ => Map::new(),
    };
    // Month keys are compared with rsort(); only "YYYY-MM"-like non-numeric keys are handled here.
    if data.keys().any(|k| k.is_empty() || k.parse::<i64>().is_ok() || k.bytes().any(|b| b.is_ascii_whitespace())) {
        return Step::Php;
    }
    let month = current_month();
    let mut counts = match data.get(&month) {
        Some(Value::Object(m)) => m.clone(),
        Some(Value::Array(a)) if a.is_empty() => Map::new(),
        Some(Value::Array(_)) => return Step::Php,
        _ => Map::new(),
    };
    if catalog.label(button).is_some() {
        let k = catalog.counter_key(button);
        let n = step!(php::int_cast(counts.get(&k)));
        let Some(n) = n.checked_add(1) else { return Step::Php };
        counts.insert(k, json!(n));
    }
    data.insert(month, Value::Object(counts));
    let mut months: Vec<String> = data.keys().cloned().collect();
    // rsort of non-numeric strings: byte order, descending (numeric-looking strings were sent to PHP above)
    if months.iter().any(|m| looks_numeric(m)) {
        return Step::Php;
    }
    months.sort_by(|a, b| b.as_bytes().cmp(a.as_bytes()));
    for old in months.iter().skip(MONTHS_KEPT) {
        data.shift_remove(old);
    }
    fh.replace(php::encode(&Value::Object(data), php::SLASHES).as_bytes());
    Step::Go(())
}

/// Whether PHP's comparison would treat this string as a number (leading-numeric strings like "1e3" or " 12").
fn looks_numeric(s: &str) -> bool {
    let t = s.trim_start_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']);
    let t = t.strip_prefix(['+', '-']).unwrap_or(t);
    t.starts_with(|c: char| c.is_ascii_digit() || c == '.') && t.trim_end_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']).parse::<f64>().is_ok()
}

/// `raasAccountBucket($uidOrEmail)`.
pub fn account_bucket(uid_or_email: &str) -> String {
    let v = php_trim_lower(uid_or_email);
    php::sha256_hex(format!("raas-account:{v}").as_bytes())[..32].to_string()
}

fn php_trim_lower(s: &str) -> String {
    super::env::php_trim(s).to_ascii_lowercase()
}

/// `raasSessionBuckets()`: the signed-in account's buckets (by id, then by e-mail), none for a guest or nobody.
pub fn session_buckets(ctx: &Ctx) -> Step<Vec<String>> {
    let Some(session) = step!(auth::auth_session(ctx)) else { return Step::Go(Vec::new()) };
    if session.guest_until > 0 {
        return Step::Go(Vec::new());
    }
    let mut out: Vec<String> = Vec::new();
    for v in [&session.uid, &session.email] {
        if v.is_empty() {
            continue;
        }
        let b = account_bucket(v);
        if !out.contains(&b) {
            out.push(b);
        }
    }
    Step::Go(out)
}

/// What `raasBudgetGet` returns.
#[derive(Debug, Clone, PartialEq)]
pub struct Budget {
    pub limit: Option<f64>,
    pub avatar: String,
    pub at: Option<i64>,
}

fn budget_decode(doc: Option<&Value>) -> Budget {
    let cents = php::as_int(php::get(doc, "cents")).filter(|c| *c > 0);
    let avatar = php::get(doc, "avatar").and_then(Value::as_str).filter(|a| AVATARS.contains(a)).unwrap_or(AVATARS[0]).to_string();
    Budget { limit: cents.map(|c| php::int_div(c, 100)), avatar, at: php::as_int(php::get(doc, "at")) }
}

fn is_owner(owner: &str) -> bool {
    owner.len() == 32 && owner.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `raasBudgetFile($owner)`.
fn budget_file(app: &Path, owner: &str) -> PathBuf {
    dir(app).join(format!("budget-{owner}.json"))
}

/// `raasBudgetGet($owner)`.
pub fn budget_get(app: &Path, owner: &str) -> Step<Budget> {
    if !is_owner(owner) {
        return Step::Go(budget_decode(None));
    }
    if !stores_reachable() {
        return Step::Php;
    }
    let file = budget_file(app, owner);
    let raw = if file.is_file() { std::fs::read(&file).unwrap_or_default() } else { Vec::new() };
    let doc = if raw.is_empty() { None } else { step!(php::decode(&raw)) };
    Step::Go(budget_decode(doc.as_ref()))
}

/// The new limit given to `raasBudgetSet`: `false` (keep), `null` (remove) or an amount.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Limit {
    Keep,
    Remove,
    Usd(f64),
}

/// Why `raasBudgetSet` refused (its `InvalidArgumentException` message) or failed (`RuntimeException`: 503).
#[derive(Debug, PartialEq)]
pub enum BudgetError {
    Invalid(String),
    Storage,
}

/// `raasBudgetSet($owner, $limit, $avatar)`.
pub fn budget_set(app: &Path, owner: &str, limit: Limit, avatar: Option<&str>) -> Step<Result<(), BudgetError>> {
    if !is_owner(owner) {
        return Step::Go(Err(BudgetError::Invalid("Sin cuenta ni navegador reconocido.".into())));
    }
    if let Limit::Usd(l) = limit {
        if !(l.is_finite() && l >= 0.01 && l <= BUDGET_MAX) {
            return Step::Go(Err(BudgetError::Invalid(format!("El límite debe estar entre US$0.01 y US${}.", php::number_format(BUDGET_MAX, 2, ".", ",")))));
        }
    }
    if avatar.is_some_and(|a| !AVATARS.contains(&a)) {
        return Step::Go(Err(BudgetError::Invalid("Esa cara no existe.".into())));
    }
    if !stores_reachable() {
        return Step::Php;
    }
    let Ok(mut fh) = Locked::open(&budget_file(app, owner)) else { return Step::Go(Err(BudgetError::Storage)) };
    let raw = fh.read_all();
    let doc = if raw.is_empty() { None } else { step!(php::decode(&raw)) };
    let cur = budget_decode(doc.as_ref());
    let cents = match limit {
        Limit::Keep => cur.limit.map(php::cents),
        Limit::Remove => None,
        Limit::Usd(l) => Some(php::cents(l)),
    };
    let at = if limit == Limit::Keep { cur.at } else { Some(auth::now()) };
    let next = json!({"cents": cents, "avatar": avatar.map(str::to_string).unwrap_or(cur.avatar), "at": at});
    fh.replace(php::encode(&next, php::DEFAULT).as_bytes());
    Step::Go(Ok(()))
}

/// `raasBudgetAllows($buckets, $owner, $button)`.
pub fn budget_allows(app: &Path, catalog: &Catalog, buckets: &[String], owner: &str, button: &str) -> Step<bool> {
    let price = catalog.price(button);
    if price <= 0.0 {
        return Step::Go(true);
    }
    let Some(limit) = step!(budget_get(app, owner)).limit else { return Step::Go(true) };
    let summary = step!(read_many(app, catalog, buckets));
    let spent = summary.get("totalUsd").and_then(Value::as_f64).unwrap_or(0.0);
    Step::Go(php::cents(spent + price) <= php::cents(limit))
}

/// `raasBudgetView($owner, $summary)`.
pub fn budget_view(app: &Path, owner: &str, summary: &Map<String, Value>) -> Step<Value> {
    let b = step!(budget_get(app, owner));
    let spent = summary.get("totalUsd").and_then(Value::as_f64).unwrap_or(0.0);
    let left = b.limit.map(|l| {
        let r = php::round(l - spent, 2);
        if r > 0.0 { r } else { 0.0 }
    });
    let mut v = Map::new();
    v.insert("limit".into(), b.limit.map(fl).unwrap_or(Value::Null));
    v.insert("avatar".into(), json!(b.avatar));
    v.insert("savedAt".into(), json!(b.at));
    v.insert("spent".into(), fl(spent));
    v.insert("left".into(), left.map(fl).unwrap_or(Value::Null));
    v.insert("max".into(), fl(BUDGET_MAX));
    Step::Go(Value::Object(v))
}

/* ------------------------------------------------------------ platform-peak-lib.php ------------------------------------------------------------ */

/// `getenv('HASHCOD_PEAK_OFF') !== '1' && peakState()['mode'] === 'pause'`: a TBU pause is under way.
pub fn peak_paused() -> Step<bool> {
    if std::env::var_os("HASHCOD_PEAK_OFF").is_some_and(|v| v == "1") {
        return Step::Go(false);
    }
    let now = {
        let clock = php::getenv("HASHCOD_PEAK_CLOCK");
        if !clock.is_empty() && clock.bytes().all(|b| b.is_ascii_digit()) {
            match clock.parse::<i64>() {
                Ok(t) if t <= 253_402_300_799 => t,
                _ => return Step::Php,
            }
        } else {
            auth::now()
        }
    };
    let zone = {
        let name = php::getenv("HASHCOD_PEAK_TZ");
        let name = if name.is_empty() || name == "0" { "America/Santo_Domingo".to_string() } else { name };
        let name = if auth::PHP_TIME_ZONES.contains(&name.as_str()) { name } else { "America/Santo_Domingo".to_string() };
        match name.parse::<chrono_tz::Tz>() {
            Ok(tz) => tz,
            Err(_) => return Step::Php,
        }
    };
    use chrono::{Duration, LocalResult, TimeZone};
    let Some(at) = chrono::DateTime::from_timestamp(now, 0) else { return Step::Php };
    let today = at.with_timezone(&zone).date_naive();
    for offset in [-1i64, 0, 1] {
        let day = today + Duration::days(offset);
        for hhmm in [(0, 0), (16, 0), (18, 0), (20, 0)] {
            let Some(naive) = day.and_hms_opt(hhmm.0, hhmm.1, 0) else { return Step::Php };
            let start = match zone.from_local_datetime(&naive) {
                LocalResult::Single(t) => t.timestamp(),
                _ => return Step::Php, // a DST gap or overlap: PHP's own rules decide
            };
            if start <= now && now < start + 1800 {
                return Step::Go(true);
            }
        }
    }
    Step::Go(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counter_keys() {
        assert_eq!(counter_parts("1-1@49"), Some(("1-1", Some("49"))));
        assert_eq!(counter_parts("m-pdf"), Some(("m-pdf", None)));
        assert_eq!(counter_parts("1-1@1234567"), None);
        assert_eq!(counter_parts("1-1@"), None);
        assert_eq!(counter_parts("A-1"), None);
        assert_eq!(counter_parts("@5"), None);
    }

    #[test]
    fn buckets_like_php() {
        // php -r 'echo substr(hash("sha256", "raas-account:" . strtolower(trim(" A@B.C\n"))), 0, 32);'
        assert_eq!(account_bucket(" A@B.C\n"), php::sha256_hex(b"raas-account:a@b.c")[..32]);
    }

    #[test]
    fn summary_lines() {
        let catalog = Catalog { items: DEFAULT_CATALOG.to_vec() };
        let s = match summarize(&catalog, &[("1-1@49".into(), 2), ("1-1".into(), 1), ("3-2@199".into(), 1), ("zz".into(), 5), ("1-1@049".into(), 1), ("1-2@20".into(), 0)]) {
            Step::Go(s) => s,
            _ => panic!(),
        };
        let items = s["items"].as_array().unwrap();
        assert_eq!(items[0]["key"], "3-2");
        assert_eq!(items[1]["usd"], fl(1.47));
        assert_eq!(items[1]["count"], 3);
        assert_eq!(items[2]["price"], fl(0.79)); // legacy price of a counter without "@"
        assert_eq!(s["totalClicks"], 5);
        assert_eq!(s["totalUsd"], fl(4.25));
    }
}
