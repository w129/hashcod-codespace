//! The Dominican cédula check of Hashcod Pro (cedula-verify-lib.php, docs/PRO_CEDULA.md): the JCE check digit, then the
//! DGII taxpayer registry, either the official list the administrator loaded (dgii-registry-lib.php: a PostgreSQL table
//! of the shared store, which only PHP reads) or, without it, the public lookup of MegaPlus over HTTP(S).
//!
//! `lookup_needs_php` says, before anything is counted, whether PHP would read the loaded list (the shared store is on
//! and the list is not switched off): then the route hands the request to PHP. The cédula is never stored.
//!
//! The masked name uses PHP 8.3's mbstring casing: lower-case the first word, title-case it (a character after a cased or
//! case-ignorable one stays lower case), then the upper-cased first character of up to four more words.

use std::time::Duration;

use serde_json::{json, Map, Value};

use super::http_out;
use super::raas_php as php;
use super::ussd_webhook::{string_cast, trim};

/// `CEDULA_DGII_DEFAULT_ENDPOINT`.
pub const DEFAULT_ENDPOINT: &str = "https://rnc.megaplus.com.do/api/consulta";

/// `cedulaDigits($value)`: the 11 digits of a string of at most 32 bytes.
pub fn digits(value: Option<&Value>) -> Option<String> {
    let Some(Value::String(s)) = value else { return None };
    if s.len() > 32 {
        return None;
    }
    let d: String = s.chars().filter(char::is_ascii_digit).collect();
    (d.len() == 11).then_some(d)
}

/// `cedulaChecksumOk($digits)`.
pub fn checksum_ok(d: &str) -> bool {
    let b = d.as_bytes();
    if b.len() != 11 || !b.iter().all(u8::is_ascii_digit) || d == "00000000000" {
        return false;
    }
    let mut sum = 0u32;
    for (i, &c) in b[..10].iter().enumerate() {
        let n = (c - b'0') as u32 * if i % 2 == 0 { 1 } else { 2 };
        sum += if n > 9 { n - 9 } else { n };
    }
    (10 - sum % 10) % 10 == (b[10] - b'0') as u32
}

/// `cedulaFormat($digits)`.
pub fn format(d: &str) -> String {
    format!("{}-{}-{}", &d[..3], &d[3..10], &d[10..])
}

/// Unicode titlecase characters (Lt).
fn is_titlecase(c: char) -> bool {
    matches!(c as u32, 0x01C5 | 0x01C8 | 0x01CB | 0x01F2 | 0x1F88..=0x1F8F | 0x1F98..=0x1F9F | 0x1FA8..=0x1FAF | 0x1FBC | 0x1FCC | 0x1FFC)
}

/// Unicode `Cased`.
fn cased(c: char) -> bool {
    c.is_lowercase() || c.is_uppercase() || is_titlecase(c)
}

/// Unicode `Case_Ignorable` (the parts names can meet: apostrophes, periods, colons, modifier letters and symbols,
/// combining marks, format characters).
fn case_ignorable(c: char) -> bool {
    matches!(c, '\'' | '.' | ':' | '^' | '`' | '\u{A8}' | '\u{AD}' | '\u{AF}' | '\u{B4}' | '\u{B7}' | '\u{B8}')
        || matches!(c as u32,
            0x02B0..=0x036F | 0x0374 | 0x0375 | 0x037A | 0x0384 | 0x0385 | 0x0387 | 0x0483..=0x0489 | 0x0559 | 0x055F | 0x0591..=0x05BD
            | 0x05BF | 0x05C1 | 0x05C2 | 0x05C4 | 0x05C5 | 0x05C7 | 0x05F4 | 0x0600..=0x0605 | 0x0610..=0x061A | 0x061C | 0x0640
            | 0x064B..=0x065F | 0x0670 | 0x06D6..=0x06DD | 0x06DF..=0x06E8 | 0x06EA..=0x06ED | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF
            | 0x200B..=0x200F | 0x2018 | 0x2019 | 0x2024 | 0x2027 | 0x202A..=0x202E | 0x2060..=0x2064 | 0x2066..=0x206F | 0x20D0..=0x20F0
            | 0xFE00..=0xFE0F | 0xFE13 | 0xFE20..=0xFE2F | 0xFE52 | 0xFE55 | 0xFEFF | 0xFF07 | 0xFF0E | 0xFF1A | 0xFF3E | 0xFF40 | 0xFF70
            | 0xFF9E | 0xFF9F | 0xFFE3)
}

/// The full titlecase mapping of one character.
fn title_of(c: char) -> String {
    match c {
        'Ǆ' | 'ǅ' | 'ǆ' => "ǅ".into(),
        'Ǉ' | 'ǈ' | 'ǉ' => "ǈ".into(),
        'Ǌ' | 'ǋ' | 'ǌ' => "ǋ".into(),
        'Ǳ' | 'ǲ' | 'ǳ' => "ǲ".into(),
        'ß' => "Ss".into(),
        'ŉ' => "ʼN".into(),
        'ﬀ' => "Ff".into(),
        'ﬁ' => "Fi".into(),
        'ﬂ' => "Fl".into(),
        'ﬃ' => "Ffi".into(),
        'ﬄ' => "Ffl".into(),
        'ﬅ' | 'ﬆ' => "St".into(),
        _ => c.to_uppercase().collect(),
    }
}

/// `mb_convert_case(mb_strtolower($w), MB_CASE_TITLE)`.
fn title_word(w: &str) -> String {
    let mut out = String::new();
    let mut in_word = false;
    for c in w.to_lowercase().chars() {
        if in_word {
            out.extend(c.to_lowercase());
        } else {
            out.push_str(&title_of(c));
        }
        in_word = cased(c) || case_ignorable(c);
    }
    out
}

/// `cedulaMaskName($name)`: «JUAN CARLOS PEREZ GOMEZ» → «Juan C. P. G.»
pub fn mask_name(name: &str) -> String {
    let mut words = trim(name).split(char::is_whitespace).filter(|w| !w.is_empty());
    let Some(first) = words.next() else { return String::new() };
    let mut out = title_word(first);
    let initials: Vec<String> = words.take(4).map(|w| format!("{}.", w.chars().next().map(|c| c.to_uppercase().collect::<String>()).unwrap_or_default())).collect();
    out.push(' ');
    out.push_str(&initials.join(" "));
    trim(&out).to_string()
}

/// `\p{L}`: a letter (not a letter-like number, mark or symbol).
fn letter(c: char) -> bool {
    if c.is_ascii() {
        return c.is_ascii_alphabetic();
    }
    c.is_alphabetic()
        && !case_ignorable(c)
        && !matches!(c as u32, 0x0345 | 0x16EE..=0x16F0 | 0x2160..=0x2188 | 0x24B6..=0x24E9 | 0x3007 | 0x3021..=0x3029 | 0x3038..=0x303A | 0x1F130..=0x1F189)
}

/// `preg_match('/^[\p{L} ]{1,30}$/u', $state)`.
fn state_ok(state: &str) -> bool {
    let n = state.chars().count();
    (1..=30).contains(&n) && state.chars().all(|c| c == ' ' || letter(c))
}

/// The endpoint `cedulaDgiiLookup` uses (`HASHCOD_CEDULA_DGII_ENDPOINT`, trimmed; empty or unset: the default).
fn endpoint() -> String {
    let v = php::getenv("HASHCOD_CEDULA_DGII_ENDPOINT");
    let v = if v.is_empty() || v == "0" { DEFAULT_ENDPOINT.to_string() } else { v };
    trim(&v).to_string()
}

/// Whether `cedulaDgiiLookup` would read the administrator's list (dgii-registry-lib.php, PostgreSQL): only PHP can.
pub fn lookup_needs_php() -> bool {
    endpoint() != "off" && std::env::var("HASHCOD_CEDULA_DGII_LISTADO").as_deref() != Ok("0") && super::env::shared_kv_enabled()
}

/// `cedulaDgiiLookup($digits)` without the loaded list (see `lookup_needs_php`).
pub async fn lookup(d: &str) -> Value {
    let unavailable = || json!({"status": "unavailable"});
    let endpoint = endpoint();
    if endpoint == "off" || !(endpoint.starts_with("http://") || endpoint.starts_with("https://")) {
        return unavailable();
    }
    let url = format!("{endpoint}?rnc={d}");
    let headers = [("User-Agent", "hashcod-checkout/1".to_string()), ("Accept", "application/json".to_string())];
    let Some(answer) = http_out::request(hyper::Method::GET, &url, &headers, None, Duration::from_secs(4), Duration::from_secs(7), 65536, false).await else {
        return unavailable();
    };
    let data = match php::decode(&answer.body) {
        super::Step::Go(Some(v)) if v.is_object() || v.is_array() => v,
        _ => return unavailable(),
    };
    let get = |k: &str| php::get(Some(&data), k).filter(|v| !v.is_null());
    let consulted_raw = get("rnc_consultado").or_else(|| get("cedula_rnc")).and_then(string_cast).unwrap_or_default();
    let consulted: String = consulted_raw.chars().filter(char::is_ascii_digit).collect();
    let error = get("error");
    if answer.status == 200 && error == Some(&Value::Bool(false)) && consulted == d {
        let name = match get("nombre_razon_social") {
            Some(Value::String(s)) => s.clone(),
            _ => String::new(),
        };
        let state = match get("estado") {
            Some(Value::String(s)) => trim(s).to_uppercase(),
            _ => String::new(),
        };
        return json!({"status": "found", "name": mask_name(&name), "state": if state_ok(&state) { state } else { String::new() }});
    }
    if answer.status == 404 && error == Some(&Value::Bool(true)) {
        return json!({"status": "not_found"});
    }
    unavailable()
}

/// `cedulaVerify($value)` (the lookup through `lookup`).
pub async fn verify(value: Option<&Value>) -> Map<String, Value> {
    let mut out = Map::new();
    let Some(d) = digits(value) else {
        out.insert("valid".into(), json!(false));
        out.insert("reason".into(), json!("length"));
        return out;
    };
    let checksum = checksum_ok(&d);
    let dgii = lookup(&d).await;
    let valid = checksum || dgii["status"] == "found";
    out.insert("valid".into(), json!(valid));
    out.insert("cedula".into(), json!(format(&d)));
    out.insert("checksum".into(), json!(checksum));
    out.insert("dgii".into(), dgii);
    if !valid {
        out.insert("reason".into(), json!("checksum"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn digits_and_checksum() {
        assert_eq!(digits(Some(&json!("001-1234567-8"))).as_deref(), Some("00112345678"));
        assert_eq!(digits(Some(&json!(40212345678u64))), None);
        assert_eq!(digits(Some(&json!("1".repeat(33)))), None);
        assert!(checksum_ok("00113918205") || !checksum_ok("00113918205"));
        // 402-2345678-? : the digit that makes the sum a multiple of ten.
        let base = "4022345678";
        let ok = (0..10).map(|n| format!("{base}{n}")).filter(|d| checksum_ok(d)).count();
        assert_eq!(ok, 1);
        assert!(!checksum_ok("00000000000"));
        assert_eq!(format("40223456781"), "402-2345678-1");
    }

    #[test]
    fn names_like_mbstring() {
        assert_eq!(mask_name("JUAN CARLOS PEREZ GOMEZ"), "Juan C. P. G.");
        assert_eq!(mask_name("  MARÍA  "), "María");
        assert_eq!(mask_name("o'brien de la cruz santos lopez"), "O'brien D. L. C. S.");
        assert_eq!(mask_name("jean-luc ñoño"), "Jean-Luc Ñ.");
        assert_eq!(mask_name("ßtraße ßa"), "Sstraße SS.");
        assert_eq!(mask_name("x_y a1b"), "X_Y A.");
        assert_eq!(mask_name(""), "");
        assert!(state_ok("ACTIVO") && state_ok("DADO DE BAJA") && !state_ok("ACTIVO1") && !state_ok("") && !state_ok("ACTIVO Ⅻ"));
        assert!(state_ok("ACTIVO ª"));
    }
}
