//! The operator side of the USSD access and its SMS twin (platform-ussd-lib.php's `ussdRespond`, `ussdMonth`,
//! `ussdWebhookAuthorized`; platform-sms-lib.php), docs/USSD.md.
//!
//! Only the file store is reproduced (`data_storage/platform-ussd/ussd.json` through core/ussd.rs, `sms-seen.json`
//! here), with PHP's `fopen('c+')` + `flock(LOCK_EX)` and `json_encode` bytes. With the shared PostgreSQL store on, the
//! callers hand the request to PHP before anything runs.
//!
//! `respond` runs twice per request: first as a dry run (`write = false`, the PIN hash only checked for a form this code
//! verifies), before any rate counter moves, so every case only PHP can answer is known before a side effect; then for
//! real.

use std::path::Path;

use serde_json::{json, Map, Value};

use super::raas_php::{self as php, Locked};
use super::{raas, raas_ledger, ussd, Ctx, Step};
use crate::step;

/// The storage failed (PHP's `RuntimeException`, caught by the webhook and answered as unavailable).
#[derive(Debug, PartialEq)]
pub struct Unavailable;

/* ------------------------------------------------------------ PHP values ------------------------------------------------------------ */

/// PHP's `(string)$float` (precision 14, `%.14G` with PHP's exponent form `1.0E+25`).
pub fn float_str(f: f64) -> String {
    if f.is_nan() {
        return "NAN".into();
    }
    if f.is_infinite() {
        return if f > 0.0 { "INF".into() } else { "-INF".into() };
    }
    if f == 0.0 {
        return if f.is_sign_negative() { "-0".into() } else { "0".into() };
    }
    let s = format!("{:.13e}", f);
    let (mant, exp) = s.split_once('e').unwrap_or((&s, "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let neg = mant.starts_with('-');
    let digits: String = mant.chars().filter(char::is_ascii_digit).collect();
    let digits = digits.trim_end_matches('0');
    let digits = if digits.is_empty() { "0" } else { digits };
    let sign = if neg { "-" } else { "" };
    if exp < -4 || exp >= 14 {
        let (first, rest) = digits.split_at(1);
        let rest = if rest.is_empty() { "0" } else { rest };
        return format!("{sign}{first}.{rest}E{}{}", if exp < 0 { '-' } else { '+' }, exp.abs());
    }
    if exp < 0 {
        return format!("{sign}0.{}{digits}", "0".repeat((-exp - 1) as usize));
    }
    let point = exp as usize + 1;
    if digits.len() <= point {
        format!("{sign}{digits}{}", "0".repeat(point - digits.len()))
    } else {
        format!("{sign}{}.{}", &digits[..point], &digits[point..])
    }
}

/// `(string)$v` of a decoded JSON scalar or array (`"Array"`, with PHP's warning); `None` for null.
pub fn string_cast(v: &Value) -> Option<String> {
    match v {
        Value::Null => None,
        Value::Bool(b) => Some(if *b { "1".into() } else { String::new() }),
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(match n.as_i64() {
            Some(i) => i.to_string(),
            None => float_str(n.as_f64().unwrap_or(0.0)),
        }),
        Value::Array(_) | Value::Object(_) => Some("Array".into()),
    }
}

/// `is_scalar($v) ? (string)$v : null`.
pub fn scalar_string(v: Option<&Value>) -> Option<String> {
    match v {
        Some(Value::Array(_)) | Some(Value::Object(_)) | None => None,
        Some(v) => string_cast(v),
    }
}

/// PHP's `trim($s)` (`" \t\n\r\0\x0B"`).
pub fn trim(s: &str) -> &str {
    s.trim_matches([' ', '\t', '\n', '\r', '\0', '\x0B'])
}

/// `\s` of a PCRE pattern without `/u`: space, tab, newline, vertical tab, form feed, carriage return.
fn ascii_space(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\x0B' | '\x0C' | '\r')
}

/// `ussdPhone($raw, $plusOptional)` of a string.
pub fn phone(raw: &str, plus_optional: bool) -> Option<String> {
    let mut p: String = raw.chars().filter(|&c| !(ascii_space(c) || matches!(c, '(' | ')' | '.' | '-'))).collect();
    if plus_optional && !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()) {
        p = format!("+{p}");
    }
    if let Some(rest) = p.strip_prefix("00") {
        p = format!("+{rest}");
    }
    let digits = p.strip_prefix('+')?;
    let ok = (8..=15).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit()) && !digits.starts_with('0');
    ok.then_some(p)
}

/* ------------------------------------------------------------ the answer ------------------------------------------------------------ */

/// `ussdUsd($v)`.
fn usd(v: f64) -> String {
    format!("US${}", php::number_format(v, 2, ".", ","))
}

/// `ussdMonth($uid)`: `(limit, spent)` of this month (UTC), from «Tu límite» and the signed RaaS charges of the journal.
fn month(app: &Path, access_key: &[u8; 32], uid: &str) -> Step<(Option<f64>, f64)> {
    let limit = step!(raas::budget_get(app, &raas::account_bucket(uid))).limit;
    let month = raas::current_month();
    let mut cents: i64 = 0;
    for e in step!(raas_ledger::journal_entries(app, &format!("u:{uid}"))) {
        if !e.is_object() && !e.is_array() {
            continue;
        }
        if php::get(Some(&e), "kind") != Some(&Value::String("raas".into())) {
            continue;
        }
        let Some(t) = php::as_int(php::get(Some(&e), "t")) else { continue };
        let Some(m) = php::gm_month(t) else { return Step::Php };
        if m != month {
            continue;
        }
        let Some(Value::String(hash)) = php::get(Some(&e), "hash") else { continue };
        let prev = match php::get(Some(&e), "prev") {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(s)) => s.clone(),
            Some(Value::Number(n)) if n.is_i64() => n.to_string(),
            Some(Value::Bool(b)) => if *b { "1".into() } else { String::new() },
            Some(_) => return Step::Php,
        };
        let Some(sig) = step!(raas_ledger::journal_signature(access_key, &e, &prev)) else { return Step::Php };
        if !php::hash_equals(&sig, hash) {
            continue;
        }
        cents += php::cents(step!(php::float_cast(php::get(Some(&e), "usd"))));
    }
    Step::Go((limit, php::int_div(cents, 100)))
}

/// `ussdPinOk($pin, $hash)`; `None` for a hash only PHP's `password_verify` reads. With `verify = false`, only whether
/// it could be verified here (`Some(false)`).
fn pin_ok(access_key: &[u8; 32], pin: &str, hash: &str, verify: bool) -> Option<bool> {
    if !(pin.len() == 4 && pin.bytes().all(|b| b.is_ascii_digit())) || hash.is_empty() {
        return Some(false);
    }
    if verify {
        return ussd::pin_ok(access_key, pin, hash);
    }
    let parsed = argon2::password_hash::PasswordHash::new(hash).ok()?;
    (parsed.algorithm.as_str() == "argon2id" && argon2::Params::try_from(&parsed).is_ok()).then_some(false)
}

/// `ussdRespond($phone, $text)`. `write = false`: a dry run that changes nothing and verifies no PIN (its answer is
/// meaningless; only `Php` matters).
pub fn respond(app: &Path, access_key: &[u8; 32], phone: &str, text: &str, now: i64, write: bool) -> Step<Result<String, Unavailable>> {
    // The dry run creates nothing PHP would not have created yet (the store's directory and file, the journal's).
    if !write && !app.join("data_storage/platform-ussd/ussd.json").is_file() {
        return Step::Go(Ok(String::new()));
    }
    let Some((uid, cfg)) = (match step!(ussd::find_by_phone(app, phone)) {
        Ok(v) => v,
        Err(_) => return Step::Go(Err(Unavailable)),
    }) else {
        return Step::Go(Ok("END Numero no vinculado a ninguna cuenta.".into()));
    };
    if cfg.fails >= ussd::MAX_FAILS {
        return Step::Go(Ok("END Acceso bloqueado por intentos fallidos. Restablece tu PIN en la plataforma.".into()));
    }
    let steps: Vec<&str> = if text.is_empty() { Vec::new() } else { text.split('*').collect() };
    if steps.is_empty() {
        return Step::Go(Ok("CON Hashcod\nIngresa tu PIN de 4 digitos:".into()));
    }
    let Some(ok) = pin_ok(access_key, steps[0], &cfg.pin, write) else { return Step::Php };
    if !write {
        // Everything after the PIN check (the month, an edit) is checked as if the PIN were right.
        // Reading the journal creates its directory (`pjFile`), which PHP would not have done yet: without it there
        // is no journal to read, and only «Tu límite» is checked.
        if steps.len() == 2 {
            if app.join("data_storage/platform-journal").is_dir() {
                step!(month(app, access_key, &uid));
            } else {
                step!(raas::budget_get(app, &raas::account_bucket(&uid)));
            }
        }
        return Step::Go(Ok(String::new()));
    }
    if !ok {
        if step!(ussd::edit(app, &uid, |c| c.fails + 1, None)).is_err() {
            return Step::Go(Err(Unavailable));
        }
        return Step::Go(Ok("END PIN incorrecto.".into()));
    }
    if (cfg.fails != 0 || cfg.used_at.unwrap_or(0) < now - 60) && step!(ussd::edit(app, &uid, |_| 0, Some(now))).is_err() {
        return Step::Go(Err(Unavailable));
    }
    if steps.len() == 1 {
        return Step::Go(Ok("CON Gasto RaaS del mes:\n1. Ver limite y disponible\n2. Ver gasto actual\n3. Resumen completo".into()));
    }
    if steps.len() > 2 {
        return Step::Go(Ok("END Opcion no valida.".into()));
    }
    let (limit, spent) = step!(month(app, access_key, &uid));
    let left = limit.map(|l| {
        let r = php::round(l - spent, 2);
        if r > 0.0 { r } else { 0.0 }
    });
    let out = match (steps[1], limit, left) {
        ("1", None, _) => format!("END Sin limite de gasto.\nGasto del mes: {}", usd(spent)),
        ("1", Some(l), Some(left)) => format!("END Limite: {}\nDisponible: {}", usd(l), usd(left)),
        ("2", _, _) => format!("END Gasto RaaS del mes: {}", usd(spent)),
        ("3", None, _) => format!("END Gasto: {}\nSin limite de gasto.", usd(spent)),
        ("3", Some(l), Some(left)) => format!("END Gasto: {} de {}\nQuedan: {}", usd(spent), usd(l), usd(left)),
        _ => "END Opcion no valida.".into(),
    };
    Step::Go(Ok(out))
}

/// `ussdWebhookAuthorized()`: `USSD_WEBHOOK_SECRET` in `X-USSD-Secret`, `Authorization: Bearer` or `?token=`.
pub fn authorized(ctx: &Ctx) -> bool {
    let secret = php::getenv("USSD_WEBHOOK_SECRET");
    if secret.is_empty() {
        return true;
    }
    let auth = super::gates::server_var(ctx, "HTTP_AUTHORIZATION").unwrap_or_default();
    let bearer = auth.strip_prefix("Bearer ").unwrap_or("").to_string();
    let given = [super::gates::server_var(ctx, "HTTP_X_USSD_SECRET").unwrap_or_default(), bearer, ctx.get("token").unwrap_or_default()];
    given.iter().any(|g| !g.is_empty() && php::hash_equals(&secret, g))
}

/// Whether `$_GET` or `parse_str` would build something `core::parse_query` does not reproduce: array keys, keys with
/// leading blanks or NUL bytes, or more than `max_input_vars` (1000) pairs.
pub fn query_unusual(raw: &str) -> bool {
    let pairs: Vec<&str> = raw.split('&').filter(|p| !p.is_empty()).collect();
    pairs.len() > 1000
        || pairs.iter().any(|p| {
            let k = super::url_decode(p.split('=').next().unwrap_or(""));
            k.contains('[') || k.contains('\0') || k.starts_with([' ', '\t', '\n', '\r', '\x0B'])
        })
}

/* ------------------------------------------------------------ SMS ------------------------------------------------------------ */

/// `SMS_DEFAULT_GATEWAY`.
pub const SMS_DEFAULT_GATEWAY: &str = "https://api.sms-gate.app/3rdparty/v1";

/// `smsSender($raw)`.
pub fn sms_sender(raw: Option<&Value>) -> Option<String> {
    let Some(Value::String(raw)) = raw else { return None };
    let mut d: String = raw.chars().filter(|&c| !(ascii_space(c) || matches!(c, '(' | ')' | '.' | '-'))).collect();
    let b = d.as_bytes();
    if b.len() == 10 && b.iter().all(u8::is_ascii_digit) && (b'2'..=b'9').contains(&b[0]) && (b'2'..=b'9').contains(&b[3]) {
        d = format!("+1{d}");
    }
    phone(&d, true)
}

/// `smsToUssd($msg)`: «4826 3», «4826*3», «4826» → the USSD text; `None` for anything else.
pub fn sms_to_ussd(msg: &str) -> Option<String> {
    let m = trim(msg).as_bytes();
    if m.len() < 4 || !m[..4].iter().all(u8::is_ascii_digit) {
        return None;
    }
    let pin = std::str::from_utf8(&m[..4]).ok()?;
    let rest = &m[4..];
    if rest.is_empty() {
        return Some(pin.to_string());
    }
    // (?:[\s*#.,;-]+(\d))?$ — one or more separators, then exactly one digit at the end (a final "\n" allowed by `$`
    // only without /D: the pattern has /D, so none).
    let (last, seps) = rest.split_last()?;
    if !last.is_ascii_digit() || seps.is_empty() || !seps.iter().all(|&c| ascii_space(c as char) || b"*#.,;-".contains(&c)) {
        return None;
    }
    Some(format!("{pin}*{}", *last as char))
}

const SMS_HELP: &str = "Hashcod: envia tu PIN de 4 digitos, un espacio y la opcion:\n1 Limite y disponible\n2 Gasto del mes\n3 Resumen";

/// `smsRespond($phone, $msg)` (`write` as in `respond`).
pub fn sms_respond(app: &Path, access_key: &[u8; 32], phone: &str, msg: &str, now: i64, write: bool) -> Step<Result<String, Unavailable>> {
    let text = sms_to_ussd(msg);
    let r = match step!(respond(app, access_key, phone, text.as_deref().unwrap_or(""), now, write)) {
        Ok(r) => r,
        Err(e) => return Step::Go(Err(e)),
    };
    let tail = |r: &str| format!("Hashcod: {}", r.get(4..).unwrap_or(""));
    Step::Go(Ok(match (text, r.starts_with("CON ")) {
        (None, true) => SMS_HELP.into(),
        (Some(_), true) => "Hashcod: PIN correcto. Envia tu PIN y la opcion:\n1 Limite y disponible\n2 Gasto del mes\n3 Resumen".into(),
        _ => tail(&r),
    }))
}

/// `smsSignatureOk($body, $timestamp, $signature, $key, $now)`.
pub fn sms_signature_ok(body: &[u8], timestamp: &str, signature: &str, key: &str, now: i64) -> bool {
    let ts_ok = (9..=11).contains(&timestamp.len()) && timestamp.bytes().all(|b| b.is_ascii_digit());
    let sig_ok = signature.len() == 64 && signature.bytes().all(|b| b.is_ascii_hexdigit());
    if key.is_empty() || !ts_ok || !sig_ok {
        return false;
    }
    let t: i64 = timestamp.parse().unwrap_or(0);
    if (now - t).abs() > 300 {
        return false;
    }
    let mut data = body.to_vec();
    data.extend_from_slice(timestamp.as_bytes());
    php::hash_equals(&php::hex(&php::hmac_sha256(key.as_bytes(), &data)), &signature.to_ascii_lowercase())
}

/// `smsFirstTime($id)` (file store): `true` the first time this message id is seen in three days.
pub fn sms_first_time(app: &Path, id: &str, now: i64) -> Step<Result<bool, Unavailable>> {
    let key = format!("m:{}", &php::sha256_hex(id.as_bytes())[..40]);
    let dir = app.join("data_storage/platform-ussd");
    php::mkdir_0700(&dir);
    let Ok(mut fh) = Locked::open(&dir.join("sms-seen.json")) else { return Step::Go(Err(Unavailable)) };
    let raw = fh.read_all();
    let decoded = if raw.is_empty() { None } else { step!(php::decode(&raw)) };
    let mut seen = Map::new();
    if let Some(v) = decoded.as_ref().filter(|v| v.is_object() || v.is_array()) {
        for (k, t) in php::entries(v) {
            if let Some(t) = php::as_int(Some(t)) {
                if t > now - 3 * 86400 {
                    seen.insert(k, json!(t));
                }
            }
        }
    }
    if seen.contains_key(&key) {
        return Step::Go(Ok(false));
    }
    seen.insert(key, json!(now));
    fh.replace(php::encode(&Value::Object(seen), php::DEFAULT).as_bytes());
    Step::Go(Ok(true))
}

/// Whether `smsFirstTime` could read the «seen» list here (the dry run: nothing is created or written).
pub fn sms_seen_readable(app: &Path) -> Step<()> {
    let file = app.join("data_storage/platform-ussd/sms-seen.json");
    if file.is_file() {
        let raw = std::fs::read(&file).unwrap_or_default();
        if !raw.is_empty() {
            step!(php::decode(&raw));
        }
    }
    Step::Go(())
}

/// What `smsSend` posts: `None` when the gateway is not configured (no call is made), else `(url, user, password, body)`.
pub fn sms_request(to: &str, text: &str) -> Option<(String, String, String, Vec<u8>)> {
    let trimmed = trim(&php::getenv("SMS_GATEWAY_URL")).to_string();
    let base = if trimmed.is_empty() || trimmed == "0" { SMS_DEFAULT_GATEWAY.to_string() } else { trimmed };
    let base = base.trim_end_matches('/').to_string();
    let (user, pass) = (php::getenv("SMS_GATEWAY_USER"), php::getenv("SMS_GATEWAY_PASSWORD"));
    if !base.starts_with("https://") || user.is_empty() || pass.is_empty() {
        return None;
    }
    let body = json!({"textMessage": {"text": text}, "phoneNumbers": [to], "withDeliveryReport": false, "ttl": 3600});
    Some((format!("{base}/messages"), user, pass, php::encode(&body, php::DEFAULT).into_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn floats_as_php_prints_them() {
        assert_eq!(float_str(18095551234.0), "18095551234");
        assert_eq!(float_str(1.5), "1.5");
        assert_eq!(float_str(1e25), "1.0E+25");
        assert_eq!(float_str(0.0001), "0.0001");
        assert_eq!(float_str(0.00001), "1.0E-5");
        assert_eq!(float_str(-2.5e-7), "-2.5E-7");
        assert_eq!(float_str(123456789012345.0), "1.2345678901234E+14");
        assert_eq!(float_str(0.1 + 0.2), "0.3");
    }

    #[test]
    fn phones_and_sms_texts() {
        assert_eq!(phone("18095551234", true).as_deref(), Some("+18095551234"));
        assert_eq!(phone("18095551234", false), None);
        assert_eq!(phone("0018095551234", true), None);
        assert_eq!(phone("0018095551234", false).as_deref(), Some("+18095551234"));
        assert_eq!(sms_sender(Some(&json!("809-555-1234"))).as_deref(), Some("+18095551234"));
        assert_eq!(sms_sender(Some(&json!("1809 555 1234"))).as_deref(), Some("+18095551234"));
        assert_eq!(sms_sender(Some(&json!("CLARO"))), None);
        assert_eq!(sms_to_ussd(" 4826 3 ").as_deref(), Some("4826*3"));
        assert_eq!(sms_to_ussd("4826,;3").as_deref(), Some("4826*3"));
        assert_eq!(sms_to_ussd("4826").as_deref(), Some("4826"));
        assert_eq!(sms_to_ussd("48263"), None);
        assert_eq!(sms_to_ussd("4826 33"), None);
        assert_eq!(sms_to_ussd("hola"), None);
        assert!(query_unusual("a[]=1") && query_unusual(" x=1") && !query_unusual("phoneNumber=1&text="));
    }

    #[test]
    fn dry_run_creates_nothing_and_finds_what_only_php_reads() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path();
        let key = [7u8; 32];
        let uid = "11111111-2222-3333-4444-555555555555";
        // No store yet: nothing is created.
        assert!(matches!(respond(app, &key, "+18095551234", "4826*1", 0, false), Step::Go(Ok(_))));
        assert!(!app.join("data_storage").exists());
        let hash = ussd::pin_hash(&key, "4826").unwrap();
        let doc = json!({"users": {uid: {"phone": "+18095551234", "pin": hash, "enabled": true, "fails": 0, "at": 1, "usedAt": null}},
                         "phones": {"+18095551234": uid}});
        std::fs::create_dir_all(app.join("data_storage/platform-ussd")).unwrap();
        std::fs::write(app.join("data_storage/platform-ussd/ussd.json"), php::encode(&doc, php::DEFAULT)).unwrap();
        let before = std::fs::read(app.join("data_storage/platform-ussd/ussd.json")).unwrap();
        for text in ["", "4826", "4826*1", "1111*2", "4826*1*2"] {
            assert!(matches!(respond(app, &key, "+18095551234", text, 0, false), Step::Go(Ok(_))), "{text}");
        }
        assert!(!app.join("data_storage/platform-journal").exists(), "the journal's directory is not created by the dry run");
        assert_eq!(std::fs::read(app.join("data_storage/platform-ussd/ussd.json")).unwrap(), before);
        // A journal line PHP's json_decode reads differently: the dry run hands the request to PHP.
        let jdir = app.join("data_storage/platform-journal");
        std::fs::create_dir_all(&jdir).unwrap();
        std::fs::write(jdir.join(format!("{}.jsonl", php::sha256_hex(format!("u:{uid}").as_bytes()))), "{\"kind\":\"raas\",\"t\":1e999}\n").unwrap();
        assert!(matches!(respond(app, &key, "+18095551234", "4826*2", 0, false), Step::Php));
        assert!(matches!(respond(app, &key, "+18095551234", "4826", 0, false), Step::Go(Ok(_))), "no journal read for the menu");
        // The «seen» list of the SMS: read, never created, by the dry run.
        assert!(matches!(sms_seen_readable(app), Step::Go(())));
        assert!(!app.join("data_storage/platform-ussd/sms-seen.json").exists());
        std::fs::write(app.join("data_storage/platform-ussd/sms-seen.json"), "{\"m:x\":1e999}").unwrap();
        assert!(matches!(sms_seen_readable(app), Step::Php));
    }

    #[test]
    fn sms_gateway_request() {
        assert_eq!(sms_request("+18095551234", "x"), None, "no credentials: no call");
        std::env::set_var("SMS_GATEWAY_USER", "u");
        std::env::set_var("SMS_GATEWAY_PASSWORD", "p");
        std::env::set_var("SMS_GATEWAY_URL", " https://gw.example/api/// ");
        let (url, user, pass, body) = sms_request("+18095551234", "Hashcod: a/b\n1").unwrap();
        assert_eq!((url.as_str(), user.as_str(), pass.as_str()), ("https://gw.example/api/messages", "u", "p"));
        assert_eq!(String::from_utf8(body).unwrap(), r#"{"textMessage":{"text":"Hashcod: a\/b\n1"},"phoneNumbers":["+18095551234"],"withDeliveryReport":false,"ttl":3600}"#);
        std::env::set_var("SMS_GATEWAY_URL", "http://gw.example");
        assert_eq!(sms_request("+1", "x"), None, "HTTPS only");
        std::env::set_var("SMS_GATEWAY_URL", "0");
        assert!(sms_request("+1", "x").unwrap().0.starts_with(SMS_DEFAULT_GATEWAY));
        for k in ["SMS_GATEWAY_USER", "SMS_GATEWAY_PASSWORD", "SMS_GATEWAY_URL"] {
            std::env::remove_var(k);
        }
        assert_eq!(crate::core::http_out::basic_auth("u", "p"), "Basic dTpw");
    }

    #[test]
    fn signatures() {
        let body = br#"{"event":"sms:received"}"#;
        let sig = php::hex(&php::hmac_sha256(b"k", &[&body[..], b"1700000000"].concat()));
        assert!(sms_signature_ok(body, "1700000000", &sig.to_uppercase(), "k", 1_700_000_100));
        assert!(!sms_signature_ok(body, "1700000000", &sig, "k", 1_700_000_400));
        assert!(!sms_signature_ok(body, "1700000000", &sig, "", 1_700_000_000));
    }
}
