//! The small pieces of PHP's runtime the RaaS, debt and USSD libraries lean on, reproduced bit for bit: `round()` (with
//! PHP 8.3's pre-rounding), `number_format()`, `json_decode($raw, true)` / `json_encode()` of PHP arrays, the `(int)` and
//! `(float)` casts and `empty()` of decoded values, `hash_hkdf()`, and files opened with `fopen('c+')` + `flock()`.
//!
//! Where a value could only be reproduced approximately (a cast of an exotic value, JSON that serde_json cannot read the
//! way PHP does), the helper answers `Step::Php` so the request goes to PHP before anything is written.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::Path;

use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::env::{php_trim, Env};
use super::{Ctx, Step};

type HmacSha256 = Hmac<Sha256>;

const PHP_JSON_DEPTH: usize = 512;
const SERDE_SAFE_DEPTH: usize = 100;

/* ------------------------------------------------------------ numbers ------------------------------------------------------------ */

fn intpow10(power: i32) -> f64 {
    if !(0..=22).contains(&power) {
        return 10f64.powi(power);
    }
    const POWERS: [f64; 23] = [
        1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
    ];
    POWERS[power as usize]
}

/// `php_round_helper(value, PHP_ROUND_HALF_UP)`.
fn round_helper(value: f64) -> f64 {
    if value >= 0.0 {
        (value + 0.5).floor()
    } else {
        (value - 0.5).ceil()
    }
}

/// PHP 8.3's `round($value, $places)` for a float (`_php_math_round`, with its pre-rounding to 15 significant digits).
pub fn round(value: f64, places: i32) -> f64 {
    if !value.is_finite() || value == 0.0 {
        return value;
    }
    let precision_places = 14 - value.abs().log10().floor() as i32;
    let f1 = intpow10(places.abs());
    let mut tmp;
    if precision_places > places && precision_places - 15 < places {
        let use_precision = precision_places;
        let f2 = intpow10(use_precision.abs());
        tmp = if use_precision >= 0 { value * f2 } else { value / f2 };
        tmp = round_helper(tmp);
        let rest = (places - use_precision).max(-(4 * 15));
        tmp /= intpow10(rest.abs());
    } else {
        tmp = if places >= 0 { value * f1 } else { value / f1 };
        if tmp.abs() >= 1e15 {
            return value;
        }
    }
    tmp = round_helper(tmp);
    if places > 0 {
        tmp / f1
    } else {
        tmp * f1
    }
}

/// `(int)round($usd * 100)` (`raasCents`).
pub fn cents(usd: f64) -> i64 {
    float_to_int(round(usd * 100.0, 0))
}

/// PHP's `(int)` of a float (`zend_dval_to_lval`): truncation; infinities, NaN and values out of range are 0.
pub fn float_to_int(f: f64) -> i64 {
    if !f.is_finite() || f >= 9.223_372_036_854_776e18 || f < -9.223_372_036_854_776e18 {
        return 0;
    }
    f as i64
}

/// `$a / $b` for two PHP ints (b ≠ 0): an int when it divides, else a float.
pub fn int_div(a: i64, b: i64) -> f64 {
    if a % b == 0 {
        (a / b) as f64
    } else {
        a as f64 / b as f64
    }
}

/// `number_format($v, $decimals, $dec_point, $thousands_sep)`.
pub fn number_format(v: f64, decimals: usize, dec_point: &str, thousands: &str) -> String {
    let r = round(v, decimals as i32);
    let neg = r < 0.0 && r != 0.0;
    let s = format!("{:.*}", decimals, r.abs());
    let (int_part, frac) = match s.split_once('.') {
        Some((i, f)) => (i.to_string(), Some(f.to_string())),
        None => (s.clone(), None),
    };
    let mut grouped = String::new();
    for (i, ch) in int_part.chars().enumerate() {
        if i > 0 && (int_part.len() - i) % 3 == 0 {
            grouped.push_str(thousands);
        }
        grouped.push(ch);
    }
    let mut out = String::new();
    // PHP prints "-0" only for a value that is still negative after rounding to the requested decimals.
    if neg && s.bytes().any(|b| b.is_ascii_digit() && b != b'0') {
        out.push('-');
    }
    out.push_str(&grouped);
    if let Some(f) = frac {
        if decimals > 0 {
            out.push_str(dec_point);
            out.push_str(&f);
        }
    }
    out
}

/// A PHP float as a JSON value (`json_encode` writes it with `php_float`).
pub fn fl(f: f64) -> Value {
    serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null)
}

/// A float as `json_encode` writes it (serialize_precision = -1).
pub fn php_float(f: f64) -> String {
    let a = f.abs();
    if a >= 1e17 || (f != 0.0 && a < 1e-4) {
        let s = format!("{f:e}");
        let (mant, exp) = s.split_once('e').unwrap_or((&s, "0"));
        let mant = if mant.contains('.') { mant.to_string() } else { format!("{mant}.0") };
        let exp = if exp.starts_with('-') { exp.to_string() } else { format!("+{exp}") };
        return format!("{mant}e{exp}");
    }
    format!("{f}")
}

/// `(int)$v` of a decoded JSON value. `Php` for what is rarely seen and costly to mimic (numeric strings, arrays).
pub fn int_cast(v: Option<&Value>) -> Step<i64> {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => Step::Go(0),
        Some(Value::Bool(true)) => Step::Go(1),
        Some(Value::Number(n)) => match n.as_i64() {
            Some(i) => Step::Go(i),
            None => {
                let f = n.as_f64().unwrap_or(0.0);
                if f.is_finite() && f.abs() < 9.2e18 {
                    Step::Go(f as i64)
                } else {
                    Step::Php
                }
            }
        },
        Some(Value::String(s)) if s.is_empty() => Step::Go(0),
        Some(Value::String(s)) if s.len() <= 18 && s.bytes().all(|b| b.is_ascii_digit()) => Step::Go(s.parse().unwrap_or(0)),
        _ => Step::Php,
    }
}

/// `(float)$v` of a decoded JSON value; `Php` for strings and arrays.
pub fn float_cast(v: Option<&Value>) -> Step<f64> {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => Step::Go(0.0),
        Some(Value::Bool(true)) => Step::Go(1.0),
        Some(Value::Number(n)) => Step::Go(n.as_f64().unwrap_or(0.0)),
        _ => Step::Php,
    }
}

/// `is_int($v)`.
pub fn as_int(v: Option<&Value>) -> Option<i64> {
    v.and_then(|v| if v.is_i64() || (v.is_u64() && v.as_i64().is_some()) { v.as_i64() } else { None })
}

/// PHP's `empty($v)` for a decoded value (absent counts as empty).
pub fn empty(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => true,
        Some(Value::Number(n)) => n.as_f64() == Some(0.0),
        Some(Value::String(s)) => s.is_empty() || s == "0",
        Some(Value::Array(a)) => a.is_empty(),
        Some(Value::Object(o)) => o.is_empty(),
        _ => false,
    }
}

/// `$a[$key]` of a decoded value that PHP holds as an array (objects and lists alike); `None` for anything else.
pub fn get<'a>(v: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    match v? {
        Value::Object(m) => m.get(key),
        Value::Array(items) => key.parse::<usize>().ok().filter(|i| i.to_string() == key).and_then(|i| items.get(i)),
        _ => None,
    }
}

/// `is_array($v)`.
pub fn is_array(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Object(_)) | Some(Value::Array(_)))
}

/// The entries of a PHP array (`foreach ($a as $k => $v)`), with list indexes as keys.
pub fn entries(v: &Value) -> Vec<(String, &Value)> {
    match v {
        Value::Object(m) => m.iter().map(|(k, v)| (k.clone(), v)).collect(),
        Value::Array(items) => items.iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
        _ => Vec::new(),
    }
}

/* ------------------------------------------------------------ JSON ------------------------------------------------------------ */

/// `json_decode($raw, true)`: `Go(None)` where PHP returns null (syntax error, bad UTF-8, nesting of 512 or more, or
/// the JSON `null` itself); `Php` where serde_json cannot read it the way PHP does.
pub fn decode(raw: &[u8]) -> Step<Option<Value>> {
    let depth = nesting(raw);
    if depth >= PHP_JSON_DEPTH {
        return Step::Go(None);
    }
    if depth > SERDE_SAFE_DEPTH {
        return Step::Php;
    }
    // PHP accepts leading/trailing JSON whitespace only; serde_json is the same.
    match serde_json::from_slice::<Value>(&int_zeros(raw)) {
        Ok(Value::Null) => Step::Go(None),
        Ok(v) => Step::Go(Some(php_numbers(v))),
        Err(e) if e.to_string().contains("number out of range") => Step::Php,
        Err(_) => Step::Go(None),
    }
}

fn nesting(raw: &[u8]) -> usize {
    let (mut depth, mut max, mut in_string, mut escaped) = (0usize, 0usize, false, false);
    for &b in raw {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            continue;
        }
        match b {
            b'"' => in_string = true,
            b'[' | b'{' => {
                depth += 1;
                max = max.max(depth);
            }
            b']' | b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    max
}

/// The literal `-0` is the integer 0 for PHP but the float -0.0 for serde_json.
fn int_zeros(raw: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    let mut out: Option<Vec<u8>> = None;
    let (mut in_string, mut escaped) = (false, false);
    for i in 0..raw.len() {
        let b = raw[i];
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            continue;
        }
        if b == b'"' {
            in_string = true;
        } else if b == b'-'
            && raw.get(i + 1) == Some(&b'0')
            && !matches!(raw.get(i + 2), Some(c) if c.is_ascii_digit() || matches!(c, b'.' | b'e' | b'E'))
            && !matches!(i.checked_sub(1).map(|p| raw[p]), Some(b'e' | b'E'))
        {
            out.get_or_insert_with(|| raw.to_vec())[i] = b' ';
        }
    }
    out.map_or(std::borrow::Cow::Borrowed(raw), std::borrow::Cow::Owned)
}

fn php_numbers(v: Value) -> Value {
    match v {
        Value::Number(n) if n.is_u64() && n.as_i64().is_none() => fl(n.as_u64().unwrap_or(0) as f64),
        Value::Array(items) => Value::Array(items.into_iter().map(php_numbers).collect()),
        Value::Object(map) => Value::Object(map.into_iter().map(|(k, v)| (k, php_numbers(v))).collect()),
        other => other,
    }
}

/// `json_encode` flags in use here.
#[derive(Clone, Copy)]
pub struct Flags {
    pub unicode: bool,
    pub slashes: bool,
}
/// `json_encode($v)`.
pub const DEFAULT: Flags = Flags { unicode: false, slashes: false };
/// `JSON_UNESCAPED_SLASHES`.
pub const SLASHES: Flags = Flags { unicode: false, slashes: true };
/// `JSON_UNESCAPED_UNICODE`.
pub const UNICODE: Flags = Flags { unicode: true, slashes: false };
/// `JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES`.
pub const UNICODE_SLASHES: Flags = Flags { unicode: true, slashes: true };

/// `json_encode($v, $flags)` of the PHP array `v` stands for: an object whose keys are exactly 0..n-1 in order (an empty
/// one included) is a list; floats are written as PHP writes them.
pub fn encode(v: &Value, flags: Flags) -> String {
    let mut out = String::new();
    encode_value(v, flags, &mut out);
    out
}

fn encode_value(v: &Value, flags: Flags, out: &mut String) {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => match n.as_i64() {
            Some(i) => out.push_str(&i.to_string()),
            None => out.push_str(&php_float(n.as_f64().unwrap_or(0.0))),
        },
        Value::String(s) => encode_str(s, flags, out),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                encode_value(item, flags, out);
            }
            out.push(']');
        }
        Value::Object(map) => {
            let list = map.keys().enumerate().all(|(i, k)| *k == i.to_string());
            out.push(if list { '[' } else { '{' });
            for (i, (key, item)) in map.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if !list {
                    encode_str(key, flags, out);
                    out.push(':');
                }
                encode_value(item, flags, out);
            }
            out.push(if list { ']' } else { '}' });
        }
    }
}

fn encode_str(s: &str, flags: Flags, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '/' if !flags.slashes => out.push_str("\\/"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 || (!flags.unicode && (c as u32) > 0x7f) || c == '\u{2028}' || c == '\u{2029}' => {
                let mut buf = [0u16; 2];
                for unit in c.encode_utf16(&mut buf) {
                    out.push_str(&format!("\\u{unit:04x}"));
                }
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

/* ------------------------------------------------------------ hashes ------------------------------------------------------------ */

pub fn sha256_hex(data: &[u8]) -> String {
    hex(&Sha256::digest(data))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut mac = HmacSha256::new_from_slice(key).expect("any key length works");
    mac.update(data);
    mac.finalize().into_bytes().into()
}

/// `hash_hkdf('sha256', $ikm, 32, $info)` (empty salt).
pub fn hkdf32(ikm: &[u8], info: &str) -> [u8; 32] {
    let prk = hmac_sha256(&[0u8; 32], ikm);
    let mut t = info.as_bytes().to_vec();
    t.push(1);
    hmac_sha256(&prk, &t)
}

/// `mldsaAccessSecret()`: the raw 32-byte key every signed record of the platform derives from. `Php` exactly where
/// `auth::access_secret` is (a secret only PHP reads, or one PHP would generate now).
pub fn access_key(env: &Env) -> Step<[u8; 32]> {
    let mut first = String::new();
    for (i, name) in ["L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY"].iter().enumerate() {
        let Ok(raw) = env.secret(name) else { return Step::Php };
        let v = php_trim(&raw);
        if v.len() >= 32 {
            return Step::Go(derive(v));
        }
        if i == 0 {
            first = raw;
        }
    }
    if !first.is_empty() {
        return Step::Go(derive(&first));
    }
    Step::Php
}

fn derive(value: &str) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"hc|mldsa87|v2|");
    h.update(value.as_bytes());
    h.finalize().into()
}

/// PHP's `hash_equals` for two strings.
pub fn hash_equals(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/* ------------------------------------------------------------ request ------------------------------------------------------------ */

/// `$_SERVER['HTTP_X']` as PHP's built-in server fills it: header names with `-` and `_` meet in one variable, the last
/// such header wins.
pub fn server_var(ctx: &Ctx, name: &str) -> Option<String> {
    let want: String = name.chars().map(|c| if c == '-' { '_' } else { c.to_ascii_uppercase() }).collect();
    let mut found = None;
    for key in ctx.headers.keys() {
        let k: String = key.as_str().chars().map(|c| if c == '-' { '_' } else { c.to_ascii_uppercase() }).collect();
        if k == want {
            found = ctx.headers.get(key).map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned());
        }
    }
    found
}

/// `isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site'`.
pub fn cross_site(ctx: &Ctx) -> bool {
    server_var(ctx, "sec-fetch-site").as_deref() == Some("cross-site")
}

/// `getenv($name)` as a string (`false` reads as empty).
pub fn getenv(name: &str) -> String {
    std::env::var_os(name).map(|v| v.to_string_lossy().into_owned()).unwrap_or_default()
}

/// `gmdate('Y-m', $t)`; `None` for instants PHP would not print as a plain 4-digit year.
pub fn gm_month(t: i64) -> Option<String> {
    if !(0..=253_402_300_799).contains(&t) {
        return None;
    }
    chrono::DateTime::from_timestamp(t, 0).map(|d| d.format("%Y-%m").to_string())
}

/// `gmmktime(0, 0, 0, $month, $day, $year)` with PHP's overflow of month and day.
pub fn gmmktime(year: i64, month: i64, day: i64) -> i64 {
    let m0 = month - 1;
    let y = year + m0.div_euclid(12);
    let m = m0.rem_euclid(12) + 1;
    days_from_civil(y, m, 1) * 86400 + (day - 1) * 86400
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/* ------------------------------------------------------------ files ------------------------------------------------------------ */

/// `@mkdir($dir, 0700, true)` when it is missing (each new directory 0700, as PHP's umask-free mode bits allow).
pub fn mkdir_0700(dir: &Path) {
    if !dir.is_dir() {
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir);
    }
}

/// `@chmod($dir, 0700)`.
pub fn chmod_0700(dir: &Path) {
    let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
}

/// A file opened as `fopen($path, 'c+')` and held under `flock(LOCK_EX)` until dropped (PHP's `flock(LOCK_UN); fclose`).
pub struct Locked(File);

impl Locked {
    pub fn open(path: &Path) -> std::io::Result<Locked> {
        let f = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(path)?;
        f.lock()?;
        Ok(Locked(f))
    }
    /// `stream_get_contents($h)` from the start.
    pub fn read_all(&mut self) -> Vec<u8> {
        let mut buf = Vec::new();
        let _ = self.0.seek(SeekFrom::Start(0));
        let _ = self.0.read_to_end(&mut buf);
        buf
    }
    /// `ftruncate($h, 0); rewind($h); fwrite($h, $data); fflush($h);`
    pub fn replace(&mut self, data: &[u8]) {
        let _ = self.0.set_len(0);
        let _ = self.0.seek(SeekFrom::Start(0));
        let _ = self.0.write_all(data);
        let _ = self.0.flush();
    }
    /// `fseek($h, 0, SEEK_END); fwrite($h, $data); fflush($h);`
    pub fn append(&mut self, data: &[u8]) {
        let _ = self.0.seek(SeekFrom::End(0));
        let _ = self.0.write_all(data);
        let _ = self.0.flush();
    }
}

impl Drop for Locked {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

/// PHP's `array_filter(explode("\n", $raw))`: the lines, without empty ones and without `"0"`.
pub fn lines(raw: &[u8]) -> Vec<&[u8]> {
    raw.split(|b| *b == b'\n').filter(|l| !l.is_empty() && *l != b"0").collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rounding_like_php() {
        // Values checked with php 8.3: round($v, 2) and round($v * 100).
        for (v, r2, r0) in [(1.005, 1.01, 101.0), (2.675, 2.68, 268.0), (1.115, 1.12, 112.0), (0.285, 0.29, 29.0), (10.075, 10.08, 1008.0), (0.1 + 0.2, 0.3, 30.0), (3.0 * 0.15, 0.45, 45.0)] {
            assert_eq!(round(v, 2), r2, "{v}");
            assert_eq!(round(v * 100.0, 0), r0, "{v}");
        }
        assert_eq!(round(-1.005, 2), -1.01);
        assert_eq!(round(0.0, 2), 0.0);
        assert_eq!(cents(0.49), 49);
        assert_eq!(cents(67.0), 6700);
    }

    #[test]
    fn number_format_like_php() {
        assert_eq!(number_format(1234567.891, 2, ".", ","), "1,234,567.89");
        assert_eq!(number_format(0.125, 2, ".", ","), "0.13");
        assert_eq!(number_format(9999999.99, 2, ".", ","), "9,999,999.99");
        assert_eq!(number_format(5.0, 2, ".", ""), "5.00");
        assert_eq!(number_format(-0.001, 2, ".", ""), "0.00");
        assert_eq!(number_format(0.5, 0, ".", ","), "1");
        assert_eq!(number_format(-12.5, 2, ".", ","), "-12.50");
        assert_eq!(number_format(100.0, 2, ".", ","), "100.00");
        assert_eq!(number_format(1000.0, 2, ".", ","), "1,000.00");
    }

    #[test]
    fn json_like_php() {
        let v = json!({"a": [1, 0.5, 67.0, -0.0], "b": {}, "c": {"0": "x", "1": "y"}, "d": "é/\u{2028}"});
        assert_eq!(encode(&v, DEFAULT), r#"{"a":[1,0.5,67,-0],"b":[],"c":["x","y"],"d":"\u00e9\/\u2028"}"#);
        assert_eq!(encode(&v, UNICODE_SLASHES), "{\"a\":[1,0.5,67,-0],\"b\":[],\"c\":[\"x\",\"y\"],\"d\":\"é/\\u2028\"}");
        assert!(matches!(decode(b"-0"), Step::Go(Some(ref v)) if v.as_i64() == Some(0)));
        assert!(matches!(decode(b"null"), Step::Go(None)));
        assert!(matches!(decode(b"{bad"), Step::Go(None)));
        assert!(matches!(decode(b"18446744073709551615"), Step::Go(Some(ref v)) if v.is_f64()));
    }

    #[test]
    fn hkdf_matches_rfc5869_shape() {
        // php -r 'echo bin2hex(hash_hkdf("sha256", "key", 32, "info"));'
        assert_eq!(hex(&hkdf32(b"key", "info")), "c9bda7518296ef2446f7e425a4132cc4e1ab7f5446630d480e96cd86adffbd1c");
    }

    #[test]
    fn civil_dates() {
        assert_eq!(gmmktime(2026, 13, 16), 1_800_057_600);
        assert_eq!(gmmktime(1970, 1, 1), 0);
        assert_eq!(gmmktime(2026, 12, 4), 1_796_342_400);
        assert_eq!(gm_month(1_796_342_400).as_deref(), Some("2026-12"));
    }

    /// `round`, `number_format` and `json_encode` of floats against PHP itself, over sums of cents and other values.
    #[test]
    fn parity_numbers_with_php() {
        if std::process::Command::new("php").arg("-v").output().map(|o| !o.status.success()).unwrap_or(true) {
            eprintln!("php not on PATH: parity test skipped");
            return;
        }
        let mut values: Vec<f64> = Vec::new();
        let mut seed: u64 = 0x2545_f491_4f6c_dd1d;
        let mut next = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        for _ in 0..3000 {
            let cents = (next() % 2_000_000) as f64;
            let n = (next() % 7 + 1) as usize;
            let mut sum = 0.0;
            for _ in 0..n {
                sum += (next() % 20_000) as f64 / 100.0;
            }
            values.push(cents / 100.0);
            values.push(sum);
            values.push(sum * 1.005 - cents / 1000.0);
            values.push((next() % 1000) as f64 / 1000.0 + 0.005);
            values.push(-((next() % 100_000) as f64) / 1000.0);
        }
        values.extend([1.005, 2.675, 0.285, 1e-5, 123_456_789.125, 9_999_999.995, 0.0, 1e15, 4.35, 8.675]);
        let input: Vec<String> = values.iter().map(|v| php_float(*v)).collect();
        let code = r#"$in = json_decode(stream_get_contents(STDIN)); $out = [];
foreach ($in as $v) { $v = (float)$v; $out[] = [json_encode(round($v, 2)), json_encode(round($v * 100)), number_format($v, 2), number_format($v, 2, '.', ''), json_encode($v), (string)(int)round($v * 100)]; }
echo json_encode($out);"#;
        let mut child = std::process::Command::new("php")
            .args(["-r", code])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        use std::io::Write as _;
        child.stdin.take().unwrap().write_all(format!("[{}]", input.join(",")).as_bytes()).unwrap();
        let out = child.wait_with_output().unwrap();
        let rows: Vec<Vec<String>> = serde_json::from_slice(&out.stdout).unwrap();
        for (v, row) in values.iter().zip(rows) {
            let ours = vec![
                php_float(round(*v, 2)),
                php_float(round(v * 100.0, 0)),
                number_format(*v, 2, ".", ","),
                number_format(*v, 2, ".", ""),
                php_float(*v),
                cents(*v).to_string(),
            ];
            assert_eq!(ours, row, "value {v:?}");
        }
    }
}
