//! PHP values as JSON: `json_encode` (with its float format and its arrays), `json_decode($raw, true)`, `round()`, and the
//! scalar casts (`(int)`, `(string)`, `empty()`) routes apply to decoded input. A PHP array is a JSON object here; when it
//! is written back it becomes a list exactly when PHP would write one (keys 0..n-1 in order, or empty).
//!
//! What cannot be reproduced exactly is reported as `Err(NeedsPhp)` so the route hands the request to PHP.

use serde_json::{Map, Number, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NeedsPhp;

/// `json_encode` flags this module reproduces.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Flags {
    /// `JSON_UNESCAPED_SLASHES`.
    pub unescaped_slashes: bool,
    /// `JSON_UNESCAPED_UNICODE`.
    pub unescaped_unicode: bool,
}

pub const DEFAULT: Flags = Flags { unescaped_slashes: false, unescaped_unicode: false };
pub const UNICODE: Flags = Flags { unescaped_slashes: false, unescaped_unicode: true };
pub const SLASHES: Flags = Flags { unescaped_slashes: true, unescaped_unicode: false };
pub const UNICODE_SLASHES: Flags = Flags { unescaped_slashes: true, unescaped_unicode: true };

/// `json_encode($value, $flags)`.
pub fn encode(value: &Value, flags: Flags) -> Vec<u8> {
    let mut out = String::new();
    write(value, &mut out, flags);
    out.into_bytes()
}

fn write(value: &Value, out: &mut String, flags: Flags) {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => match (n.as_i64(), n.as_f64()) {
            (Some(i), _) => out.push_str(&i.to_string()),
            (None, Some(f)) => out.push_str(&float_json(f)),
            _ => out.push_str(&n.to_string()),
        },
        Value::String(s) => write_str(s, out, flags),
        Value::Array(items) => write_list(items.iter(), out, flags),
        Value::Object(map) => {
            if is_list(map) {
                write_list(map.values(), out, flags);
                return;
            }
            out.push('{');
            for (i, (key, item)) in map.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_str(key, out, flags);
                out.push(':');
                write(item, out, flags);
            }
            out.push('}');
        }
    }
}

fn write_list<'a>(items: impl Iterator<Item = &'a Value>, out: &mut String, flags: Flags) {
    out.push('[');
    for (i, item) in items.enumerate() {
        if i > 0 {
            out.push(',');
        }
        write(item, out, flags);
    }
    out.push(']');
}

/// A PHP array decoded from a JSON object is a list when its keys are 0, 1, … in order (numeric-string keys become
/// integers), and an empty one is always written as `[]`.
fn is_list(map: &Map<String, Value>) -> bool {
    map.keys().enumerate().all(|(i, k)| *k == i.to_string())
}

fn write_str(s: &str, out: &mut String, flags: Flags) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '/' if !flags.unescaped_slashes => out.push_str("\\/"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 || (!flags.unescaped_unicode && (c as u32) > 0x7f) || c == '\u{2028}' || c == '\u{2029}' => {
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

/// A float as `json_encode` writes it with `serialize_precision = -1`: the shortest digits that read back the same,
/// in fixed notation unless the decimal exponent is below -4 or above 16 (then `1.0e-5`, `1.2e+17`); no `.0` on
/// integral values in fixed notation.
pub fn float_json(f: f64) -> String {
    if f == 0.0 {
        return if f.is_sign_negative() { "-0".into() } else { "0".into() };
    }
    if !f.is_finite() {
        return "0".into(); // PHP fails (Inf/NaN); never produced by the routes here
    }
    let sci = format!("{:e}", f.abs()); // shortest round-trip digits: d[.ddd]e<exp>
    let (mantissa, exp) = sci.split_once('e').expect("LowerExp has an exponent");
    let exp: i32 = exp.parse().expect("exponent");
    let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    let sign = if f < 0.0 { "-" } else { "" };
    let decpt = exp + 1;
    if decpt < -3 || decpt > 17 {
        let rest = if digits.len() > 1 { &digits[1..] } else { "0" };
        return format!("{sign}{}.{rest}e{}{}", &digits[..1], if exp < 0 { '-' } else { '+' }, exp.abs());
    }
    let n = digits.len() as i32;
    if decpt <= 0 {
        format!("{sign}0.{}{digits}", "0".repeat((-decpt) as usize))
    } else if decpt >= n {
        format!("{sign}{digits}{}", "0".repeat((decpt - n) as usize))
    } else {
        format!("{sign}{}.{}", &digits[..decpt as usize], &digits[decpt as usize..])
    }
}

/// A float as a JSON number value (non-finite values never occur in the routes; they become 0).
pub fn num(f: f64) -> Value {
    Number::from_f64(f).map(Value::Number).unwrap_or_else(|| Value::from(0))
}

/// `json_decode($raw, true)`: `Ok(None)` where PHP returns null (invalid JSON, or the literal `null`), `Err` where the
/// result may differ from PHP's (nesting deeper than serde's limit but within PHP's 512, numbers out of range).
pub fn decode(raw: &[u8]) -> Result<Option<Value>, NeedsPhp> {
    match serde_json::from_slice::<Value>(raw) {
        Ok(v) => Ok(Some(normalize(v)).filter(|v| !v.is_null())),
        Err(e) => {
            let msg = e.to_string();
            if msg.contains("recursion limit") || msg.contains("number out of range") {
                Err(NeedsPhp)
            } else {
                Ok(None)
            }
        }
    }
}

/// What PHP holds after decoding: integers beyond PHP's int are floats, and `-0` is the integer 0 (PHP reads `-0` as an
/// int; serde reads it as the float -0.0). Lists stay lists.
fn normalize(v: Value) -> Value {
    match v {
        Value::Number(n) => {
            if n.as_i64().is_some() {
                Value::Number(n)
            } else if let Some(u) = n.as_u64() {
                num(u as f64)
            } else {
                let f = n.as_f64().unwrap_or(0.0);
                if f == 0.0 && f.is_sign_negative() {
                    Value::from(0)
                } else {
                    Value::Number(n)
                }
            }
        }
        Value::Array(a) => Value::Array(a.into_iter().map(normalize).collect()),
        Value::Object(m) => Value::Object(m.into_iter().map(|(k, v)| (k, normalize(v))).collect()),
        other => other,
    }
}

/// `is_array($v)` after `json_decode(..., true)`.
pub fn is_array(v: &Value) -> bool {
    v.is_object() || v.is_array()
}

/// `$arr[$key] ?? null` on a decoded PHP array (object or list).
pub fn get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(m) => m.get(key).filter(|v| !v.is_null()),
        Value::Array(a) => key.parse::<usize>().ok().filter(|_| key == "0" || !key.starts_with('0')).and_then(|i| a.get(i)).filter(|v| !v.is_null()),
        _ => None,
    }
}

/// The values of a PHP array in order (`array_values`).
pub fn values(v: &Value) -> Vec<&Value> {
    match v {
        Value::Object(m) => m.values().collect(),
        Value::Array(a) => a.iter().collect(),
        _ => Vec::new(),
    }
}

/// `count($v)` for an array.
pub fn count(v: &Value) -> usize {
    match v {
        Value::Object(m) => m.len(),
        Value::Array(a) => a.len(),
        _ => 0,
    }
}

/// `empty($v)` for a decoded value (null, false, 0, 0.0, "", "0", empty array).
pub fn empty(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::Bool(b)) => !b,
        Some(Value::Number(n)) => n.as_f64() == Some(0.0),
        Some(Value::String(s)) => s.is_empty() || s == "0",
        Some(Value::Array(a)) => a.is_empty(),
        Some(Value::Object(m)) => m.is_empty(),
    }
}

/// `(string)$v` for a decoded value; `Err` for floats (PHP writes them with `precision = 14`, not reproduced).
pub fn strval(v: Option<&Value>) -> Result<String, NeedsPhp> {
    Ok(match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => String::new(),
        Some(Value::Bool(true)) => "1".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => match n.as_i64() {
            Some(i) => i.to_string(),
            None => return Err(NeedsPhp),
        },
        Some(Value::Array(_)) | Some(Value::Object(_)) => "Array".into(),
    })
}

/// `(int)$v` for a decoded value; `Err` for strings that are not plain integers (PHP's numeric-string rules are not
/// reproduced here beyond that).
pub fn intval(v: Option<&Value>) -> Result<i64, NeedsPhp> {
    Ok(match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => 0,
        Some(Value::Bool(true)) => 1,
        Some(Value::Number(n)) => match n.as_i64() {
            Some(i) => i,
            None => float_to_int(n.as_f64().unwrap_or(0.0)),
        },
        Some(Value::String(s)) => {
            let b = s.as_bytes();
            let digits = b.strip_prefix(b"-").unwrap_or(b);
            if !digits.is_empty() && digits.len() <= 18 && digits.iter().all(u8::is_ascii_digit) {
                s.parse().map_err(|_| NeedsPhp)?
            } else if s.is_empty() {
                0
            } else {
                return Err(NeedsPhp);
            }
        }
        Some(Value::Array(a)) => !a.is_empty() as i64,
        Some(Value::Object(m)) => !m.is_empty() as i64,
    })
}

/// `(float)$v` for a decoded value; `Err` for strings.
pub fn floatval(v: Option<&Value>) -> Result<f64, NeedsPhp> {
    Ok(match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => 0.0,
        Some(Value::Bool(true)) => 1.0,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(_)) => return Err(NeedsPhp),
        Some(Value::Array(a)) => (!a.is_empty() as i64) as f64,
        Some(Value::Object(m)) => (!m.is_empty() as i64) as f64,
    })
}

/// `zend_dval_to_lval`: truncation, 0 outside the int range (PHP 8 on 64-bit).
pub fn float_to_int(f: f64) -> i64 {
    if !f.is_finite() || f >= 9.223_372_036_854_775_808e18 || f < -9.223_372_036_854_775_808e18 {
        0
    } else {
        f.trunc() as i64
    }
}

/// `(int)"..."` for a request header value: leading whitespace, then the longest numeric prefix (an integer, or a float
/// with a fraction or exponent, which is truncated); 0 when there is none. `Err` for integer prefixes that overflow.
pub fn intval_str(s: &str) -> Result<i64, NeedsPhp> {
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() && matches!(b[i], b' ' | b'\t' | b'\n' | b'\r' | b'\x0B' | b'\x0C') {
        i += 1;
    }
    let start = i;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let int_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i - int_start;
    let mut is_float = false;
    let mut frac_digits = 0;
    if i < b.len() && b[i] == b'.' {
        let mut j = i + 1;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        frac_digits = j - i - 1;
        if int_digits > 0 || frac_digits > 0 {
            is_float = true;
            i = j;
        }
    }
    if int_digits == 0 && frac_digits == 0 {
        return Ok(0);
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let exp_start = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > exp_start {
            is_float = true;
            i = j;
        }
    }
    let text = &s[start..i];
    if is_float {
        return Ok(float_to_int(text.parse::<f64>().map_err(|_| NeedsPhp)?));
    }
    text.parse::<i64>().map_err(|_| NeedsPhp)
}

/// `preg_match` with a pattern ending in `$` but no `D` flag: `$` also matches before one final newline.
pub fn dollar_match(s: &str, pred: impl Fn(&str) -> bool) -> bool {
    pred(s) || s.strip_suffix('\n').is_some_and(&pred)
}

/// PHP's `trim()` with its default characters.
pub fn trim(s: &str) -> &str {
    s.trim_matches([' ', '\t', '\n', '\r', '\0', '\x0B'])
}

/* ------------------------------------------------------------ round() ------------------------------------------------------------ */

fn intpow10(power: i32) -> f64 {
    const POWERS: [f64; 23] = [
        1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
    ];
    if !(0..=22).contains(&power) {
        return 10f64.powf(power as f64);
    }
    POWERS[power as usize]
}

fn round_helper(value: f64) -> f64 {
    if value >= 0.0 {
        (value + 0.5).floor()
    } else {
        (value - 0.5).ceil()
    }
}

/// `round($value, $places)` (PHP_ROUND_HALF_UP) as PHP 8.3 computes it, with its pre-rounding to 15 significant digits.
pub fn round(value: f64, places: i32) -> f64 {
    if !value.is_finite() || value == 0.0 {
        return value;
    }
    let precision_places = 14 - value.abs().log10().floor() as i32;
    let f1 = intpow10(places.abs());
    let mut tmp;
    if precision_places > places && precision_places - 15 < places {
        let use_precision = precision_places;
        let basic = if use_precision >= 0 { value * intpow10(use_precision) } else { value / intpow10(-use_precision) };
        tmp = round_helper(basic);
        let diff = (places - use_precision).abs();
        tmp /= intpow10(diff);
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn floats_like_php() {
        let cases: &[(f64, &str)] = &[
            (1.0, "1"), (0.1, "0.1"), (1e-5, "1.0e-5"), (1e15, "1000000000000000"), (1e16, "10000000000000000"), (1e17, "1.0e+17"),
            (123456789012345678.0, "1.2345678901234568e+17"), (-0.0, "-0"), (0.30000000000000004, "0.30000000000000004"),
            (1.0 / 3.0, "0.3333333333333333"), (2.5e-5, "2.5e-5"), (0.0001, "0.0001"), (100.0, "100"), (-1.5, "-1.5"), (1.5e300, "1.5e+300"),
        ];
        for (f, s) in cases {
            assert_eq!(float_json(*f), *s, "{f}");
        }
    }

    #[test]
    fn arrays_like_php() {
        let v = decode(br#"[1.0, 1e2, 12345678901234567890, {}, {"0":1,"1":2}, {"1":1}, {"a":1,"a":2,"b":3}, -0, "a/b\u00e9"]"#).unwrap().unwrap();
        assert_eq!(String::from_utf8(encode(&v, DEFAULT)).unwrap(), r#"[1,100,1.2345678901234567e+19,[],[1,2],{"1":1},{"a":2,"b":3},0,"a\/b\u00e9"]"#);
        assert_eq!(String::from_utf8(encode(&v, UNICODE_SLASHES)).unwrap(), r#"[1,100,1.2345678901234567e+19,[],[1,2],{"1":1},{"a":2,"b":3},0,"a/bé"]"#);
        assert_eq!(decode(b"").unwrap(), None);
        assert_eq!(decode(b"null").unwrap(), None);
        assert_eq!(decode(b"{bad").unwrap(), None);
        assert!(decode(&[b'['; 200].iter().chain([b']'; 200].iter()).copied().collect::<Vec<u8>>()).is_err());
    }

    #[test]
    fn casts_like_php() {
        assert_eq!(strval(Some(&json!(12))).unwrap(), "12");
        assert_eq!(strval(Some(&json!(true))).unwrap(), "1");
        assert_eq!(strval(Some(&json!([1]))).unwrap(), "Array");
        assert!(strval(Some(&json!(1.5))).is_err());
        assert_eq!(intval(Some(&json!(1.9))).unwrap(), 1);
        assert_eq!(intval(Some(&json!("-12"))).unwrap(), -12);
        assert!(intval(Some(&json!("1x"))).is_err());
        assert!(empty(Some(&json!("0"))) && empty(Some(&json!({}))) && !empty(Some(&json!(" "))));
        assert_eq!(intval_str("  42abc").unwrap(), 42);
        assert_eq!(intval_str("1.5e3x").unwrap(), 1500);
        assert_eq!(intval_str("abc").unwrap(), 0);
        assert_eq!(intval_str("-7").unwrap(), -7);
        assert_eq!(intval_str(".5").unwrap(), 0);
        assert_eq!(intval_str("-.5e1").unwrap(), -5);
        assert_eq!(intval_str("1e").unwrap(), 1);
        assert_eq!(intval_str("1e400").unwrap(), 0);
        assert_eq!(intval_str("0x1A").unwrap(), 0);
        assert!(intval_str("9999999999999999999").is_err());
        assert!(dollar_match("abc\n", |s| s == "abc") && !dollar_match("abc\n\n", |s| s == "abc"));
    }

    #[test]
    fn round_like_php() {
        assert_eq!(round(0.49999999999999994, 0), 1.0);
        assert_eq!(round(0.285, 2), 0.29);
        assert_eq!(round(1.955, 2), 1.96);
        assert_eq!(round(1234.5678, -2), 1200.0);
        assert_eq!(round(5.000000000000001e-5, 4), 0.0001);
        let z = round(-0.00001, 4);
        assert!(z == 0.0 && z.is_sign_negative());
        assert_eq!(round(0.12345, 4), 0.1235);
        assert_eq!(round(1.00005, 4), 1.0001);
    }

    /// `round()` and `json_encode` of floats against PHP itself, on a few thousand values of every magnitude.
    #[test]
    #[ignore]
    fn r5parity_round_and_floats() {
        if !crate::core::r5_harness::in_child() {
            return;
        }
        let mut seed: u64 = 0x2545_f491_4f6c_dd1d;
        let mut next = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        let mut values = vec![0.285, 1.955, 5.055, 0.49999999999999994, -2.5, 1e-5, 123456.789, 0.00015, 2.675, 1.0000000000000002];
        for _ in 0..3000 {
            let mantissa = (next() % 2_000_000_000) as f64 / 1_000_000.0 - 1000.0;
            let exp = (next() % 24) as i32 - 12;
            values.push(mantissa * 10f64.powi(exp));
            values.push(f64::from_bits(0x3f00_0000_0000_0000 | (next() & 0x000f_ffff_ffff_ffff)) * if next() % 2 == 0 { 1.0 } else { -1.0 });
        }
        let input: String = values.iter().map(|v| format!("{v:e}\n")).collect();
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("in.txt"), &input).unwrap();
        let script = r#"$o=[]; foreach (file($argv[1], FILE_IGNORE_NEW_LINES) as $l) { $v=(float)$l; $o[]=json_encode([$v, round($v,1), round($v,2), round($v,4), round($v,0), round($v,-2)]); } echo implode("\n", $o);"#;
        let out = std::process::Command::new("php").args(["-r", script, dir.path().join("in.txt").to_str().unwrap()]).output().unwrap();
        let text = String::from_utf8(out.stdout).unwrap();
        for (v, line) in values.iter().zip(text.lines()) {
            let ours = format!("[{}]", [*v, round(*v, 1), round(*v, 2), round(*v, 4), round(*v, 0), round(*v, -2)].iter().map(|f| float_json(*f)).collect::<Vec<_>>().join(","));
            assert_eq!(ours, line, "value {v:e}");
        }
        assert_eq!(text.lines().count(), values.len());
    }
}

