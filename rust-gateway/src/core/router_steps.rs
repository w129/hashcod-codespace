//! Small steps router.php runs between its preamble and a route, shared by several ported routes:
//! `pqaRequirePermitForMutation` (pqc-actions-lib.php) and the PHP value casts those routes need.

use serde_json::{json, Value};

use super::{Ctx, Reply, Step};

/// `$_SERVER['HTTP_…']` as PHP's built-in server (8.3) builds it: the header name upper-cased with `-` → `_`; of a
/// repeated header only the first value counts; when two spellings map to one variable the one sent later wins.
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

/// PHP `trim()` with its default characters.
pub fn php_trim(s: &str) -> &str {
    s.trim_matches([' ', '\t', '\n', '\r', '\0', '\x0B'])
}

/// `secretGet($name, $default)`: `Php` when the value may be in a store only PHP reads.
pub fn secret_get(ctx: &Ctx, name: &str, default: &str) -> Step<String> {
    match ctx.env.secret(name) {
        Ok(v) if !v.is_empty() => Step::Go(v),
        Ok(_) => Step::Go(default.to_string()),
        Err(_) => Step::Php,
    }
}

/// `(string)$v` for a decoded JSON value (`$v ?? ''` already applied by passing `None`). `None` for a float, whose
/// PHP spelling the routes never need to reproduce (they hand such requests to PHP).
pub fn php_string(v: Option<&Value>) -> Option<String> {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => Some(String::new()),
        Some(Value::Bool(true)) => Some("1".into()),
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Number(n)) => n.as_i64().map(|i| i.to_string()),
        // "Array to string conversion" is a warning; the value is the word "Array".
        Some(Value::Array(_)) | Some(Value::Object(_)) => Some("Array".into()),
    }
}

/// PHP `(int)$value` for a decoded JSON value.
pub fn php_intval(v: &Value) -> i64 {
    match v {
        Value::Null => 0,
        Value::Bool(b) => *b as i64,
        Value::Number(n) => n.as_i64().unwrap_or_else(|| n.as_f64().filter(|f| f.is_finite()).map(|f| f.trunc() as i64).unwrap_or(0)),
        Value::String(s) => {
            // A numeric string with a fraction or an exponent ("1.9e3") is read as a float by PHP 8.
            let t = php_trim(s);
            match t.parse::<f64>() {
                Ok(f) if f.is_finite() && t.bytes().any(|b| matches!(b, b'.' | b'e' | b'E')) => f.trunc() as i64,
                _ => php_intval_str(s),
            }
        }
        Value::Array(a) => !a.is_empty() as i64,
        Value::Object(o) => !o.is_empty() as i64,
    }
}

/// PHP `(int)"..."`: optional leading whitespace, a sign, then digits (saturating).
pub fn php_intval_str(s: &str) -> i64 {
    let s = s.trim_start_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']);
    let (neg, digits) = match s.as_bytes().first() {
        Some(b'-') => (true, &s[1..]),
        Some(b'+') => (false, &s[1..]),
        _ => (false, s),
    };
    let mut n: i64 = 0;
    for b in digits.bytes().take_while(u8::is_ascii_digit) {
        n = n.saturating_mul(10).saturating_add((b - b'0') as i64);
    }
    if neg { -n } else { n }
}

/// PHP `empty()` of an array element.
pub fn php_empty(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::Bool(b)) => !b,
        Some(Value::Number(n)) => n.as_f64() == Some(0.0),
        Some(Value::String(s)) => s.is_empty() || s == "0",
        Some(Value::Array(a)) => a.is_empty(),
        Some(Value::Object(m)) => m.is_empty(),
    }
}

/// `gmdate('c', $t)` for instants from 1970 on (years past 9999 print in full, as PHP does).
pub fn gmdate_c(t: i64) -> Option<String> {
    if !(0..=1_000_000_000_000_000).contains(&t) {
        return None;
    }
    let (days, secs) = (t.div_euclid(86_400), t.rem_euclid(86_400));
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    Some(format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}+00:00", secs / 3600, secs % 3600 / 60, secs % 60))
}

/// `strtolower($s)` (ASCII only, as PHP 8 does).
pub fn php_lower(s: &str) -> String {
    s.to_ascii_lowercase()
}

/// `$array[$key]` of a PHP array decoded from JSON: an object's member, or a list's element for a numeric key.
pub fn php_index<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(m) => m.get(key),
        Value::Array(a) => key.parse::<usize>().ok().filter(|_| key == "0" || !key.starts_with('0')).and_then(|i| a.get(i)),
        _ => None,
    }
}

/// `isset($array[$key])`: present and not null.
pub fn php_isset(v: &Value, key: &str) -> bool {
    php_index(v, key).is_some_and(|x| !x.is_null())
}

/// `preg_match('/^…$/', $s)` where the pattern matches whole: PCRE's `$` without the D modifier also matches before
/// one final "\n". Returns the part the character class must cover.
pub fn pcre_dollar_body(s: &str) -> &str {
    s.strip_suffix('\n').unwrap_or(s)
}

#[cfg(test)]
thread_local! {
    /// Tests of the routes after the guard (the guard itself is `gates`' and is tested there).
    pub static GUARD_OFF: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// `platformPeriodGuard($requirePro, $peak)` (`gates::platform_period_guard`).
pub async fn period_guard(state: &crate::State, ctx: &mut Ctx, require_pro: bool, peak: bool) -> Step<()> {
    #[cfg(test)]
    if GUARD_OFF.with(|g| g.get()) {
        return Step::Go(());
    }
    super::gates::platform_period_guard(state, ctx, require_pro, peak).await
}

/// `pqaEnforcementEnabled()`.
pub fn pqa_enforcement_enabled(ctx: &Ctx) -> Step<bool> {
    let value = crate::step!(secret_get(ctx, "HASHCOD_PQC_ACTION_ENFORCE", "0"));
    Step::Go(["1", "true", "yes", "on"].contains(&php_lower(php_trim(&value)).as_str()))
}

/// `pqaRequirePermitForMutation($requestPath)` (router.php runs it for every route it reaches after the controllers
/// list). A request that carries a permit goes to PHP: checking it needs PHP's session crypto and replay store.
pub fn pqa_require_permit_for_mutation(ctx: &Ctx, request_path: &str) -> Step<()> {
    if !crate::step!(pqa_enforcement_enabled(ctx)) {
        return Step::Go(());
    }
    let method = ctx.method.as_str().to_ascii_uppercase();
    if !["POST", "PUT", "PATCH", "DELETE"].contains(&method.as_str()) {
        return Step::Go(());
    }
    if request_path == "/api/pqc-actions" || request_path == "/api/twindesk" {
        return Step::Go(());
    }
    let permit = server_var(ctx, "HTTP_X_HASHCOD_PQC_PERMIT").unwrap_or_default();
    if !php_trim(&permit).is_empty() {
        return Step::Php;
    }
    let mut reply = ctx.out.clone();
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header("Cache-Control", "no-store");
    reply.status = 428;
    reply.body = crate::seal::php_json(&json!({
        "ok": false,
        "error": "pqc_action_permit_required",
        "algorithm": "ML-DSA-87",
        "standard": "NIST FIPS 204",
    }));
    Step::Halt(reply)
}

/// What PHP's SAPI does when the script set no Content-Type: it sends `default_mimetype` with `default_charset`.
pub fn with_default_content_type(mut reply: Reply) -> Reply {
    if reply.get_header("content-type").is_none() {
        reply.headers.push(("Content-type".into(), "text/html; charset=UTF-8".into()));
    }
    reply
}

/// A HEAD request's answer as PHP's built-in server sends it: the same status and headers, no body.
pub fn head_without_body(is_head: bool, step: Step<Reply>) -> Step<Reply> {
    match step {
        Step::Go(mut r) | Step::Halt(mut r) if is_head => {
            r.body.clear();
            Step::Go(r)
        }
        other => other,
    }
}

/// A JSON reply on top of the headers sent so far (`http_response_code` + `echo`), body already encoded.
pub fn reply_with(base: &Reply, status: u16, body: Vec<u8>) -> Reply {
    let mut reply = base.clone();
    reply.status = status;
    reply.body = body;
    reply
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn casts_and_indexes() {
        assert_eq!(php_string(None).unwrap(), "");
        assert_eq!(php_string(Some(&json!(true))).unwrap(), "1");
        assert_eq!(php_string(Some(&json!(12))).unwrap(), "12");
        assert_eq!(php_string(Some(&json!([1]))).unwrap(), "Array");
        assert!(php_string(Some(&json!(1.5))).is_none());
        let list = json!(["a", "b"]);
        assert_eq!(php_index(&list, "1"), Some(&json!("b")));
        assert_eq!(php_index(&list, "01"), None);
        assert!(!php_isset(&json!({"a": null}), "a"));
        assert_eq!(pcre_dollar_body("abc\n"), "abc");
        assert_eq!(gmdate_c(1797700000).unwrap(), "2026-12-19T17:06:40+00:00");
        assert_eq!(gmdate_c(951782400).unwrap(), "2000-02-29T00:00:00+00:00");
        assert_eq!(php_intval(&json!("1.7e3")), 1700);
        assert_eq!(php_intval(&json!(" 12ab")), 12);
        assert!(php_empty(Some(&json!("0"))) && !php_empty(Some(&json!("a"))));
    }
}
