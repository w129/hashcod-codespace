//! The shared security layer of every request (security.php), with the same output and the same decisions.
//!
//! - `apply_headers`: `securityApplyHeaders()` (hardening headers and the full Content-Security-Policy with its nonce).
//! - `apply_cors`: `securityApplyCors()`.
//! - `client_ip`: `securityClientIp()` (trusted proxies, Cloudflare, Railway's `X-L8-Railway-Real-IP`).
//! - `ip_is_banned` / `ip_ban`: the same `ban_<hash>.json` files PHP reads and writes.
//! - `rate_allow_sliding`: `securityRateAllowSliding()`: same sliding-window maths, buckets, key sanitising and shard
//!   file. PHP keeps its counters in APCu, per process; Rust keeps its own for this process (`COUNTERS`), with APCu's
//!   expiry rules.
//! - `bootstrap`: `securityBootstrap($mode)` for 'api' and 'web', step by step in PHP's order.
//!
//! A step answers `Step::Php` (hand the untouched request to PHP) when it needs something only PHP has: a secret that
//! may live in PHP's encrypted vault, the shared Redis state, the abuse gate's per-process history while it enforces,
//! the reputation providers (network lookups), a Turnstile clearance token signed with a key Rust cannot know, or a
//! honeypot hit (whose decoy and bookkeeping stay in PHP).

#![allow(dead_code)] // the routes ported next call these; not all of them are used yet

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::{Ctx, Reply, Step};
use crate::step;

/* ------------------------------------------------------------ small PHP helpers ------------------------------------------------------------ */

/// PHP `trim()` with its default characters (" \t\n\r\0\x0B").
fn php_trim(s: &str) -> &str {
    s.trim_matches(|c| matches!(c, ' ' | '\t' | '\n' | '\r' | '\0' | '\x0B'))
}

/// PHP `empty()` for a string: "" and "0".
fn php_empty(s: &str) -> bool {
    s.is_empty() || s == "0"
}

const WS: [char; 6] = [' ', '\t', '\n', '\r', '\x0B', '\x0C'];

/// PHP `(int)"..."`: optional leading whitespace, a sign, then digits; anything else ends the number.
fn php_intval_str(s: &str) -> i64 {
    let s = s.trim_start_matches(WS);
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

/// PHP `(int)$value` for a decoded JSON value.
fn php_intval(v: &Value) -> i64 {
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

/// `getenv($name)`: `None` when unset (PHP's `false`).
fn getenv(name: &str) -> Option<String> {
    std::env::var(name).ok()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn sha256_hex(data: &str) -> String {
    hex(&Sha256::digest(data.as_bytes()))
}

/// `random_bytes($n)`.
fn random_bytes(n: usize) -> Vec<u8> {
    let mut buf = vec![0u8; n];
    getrandom::getrandom(&mut buf).expect("the OS random source is available");
    buf
}

#[cfg(test)]
thread_local! {
    /// Lets a test replay a request at the second PHP saw it.
    static TEST_NOW: std::cell::Cell<Option<i64>> = const { std::cell::Cell::new(None) };
}

/// `time()`.
fn now() -> i64 {
    #[cfg(test)]
    if let Some(t) = TEST_NOW.with(|c| c.get()) {
        return t;
    }
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// `date('c', $t)` in UTC (the platform's PHP has no other `date.timezone`).
fn date_c(t: i64) -> String {
    let (days, secs) = (t.div_euclid(86400), t.rem_euclid(86400));
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}+00:00", secs / 3600, secs % 3600 / 60, secs % 60)
}

/// `$_SERVER['HTTP_…']` as PHP's built-in server (8.3) builds it: the header name upper-cased with `-` → `_`; of a
/// repeated header only the first value counts; when two spellings map to one variable (`X-Real-IP`, `X_Real_IP`) the
/// one sent later wins.
fn server_var(ctx: &Ctx, var: &str) -> Option<String> {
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

/// `secretGet($name, $default)`; `Step::Php` when the value may be in a store only PHP reads.
fn secret(ctx: &Ctx, name: &str, default: &str) -> Step<String> {
    match ctx.env.secret(name) {
        Ok(v) if !v.is_empty() => Step::Go(v),
        Ok(_) => Step::Go(default.to_string()),
        Err(_) => Step::Php,
    }
}

/// `sharedStateConfigured()` (shared-state.php): `L8_REDIS_URL` or `REDIS_URL` set and not empty.
pub fn shared_state_configured() -> bool {
    ["L8_REDIS_URL", "REDIS_URL"].iter().any(|n| getenv(n).is_some_and(|v| !v.is_empty()))
}

/* ------------------------------------------------------------ JSON like json_encode ------------------------------------------------------------ */

#[derive(Clone, Copy)]
struct JsonFlags {
    unescaped_unicode: bool,
    pretty: bool,
}

/// `json_encode($v)`.
const JSON_DEFAULT: JsonFlags = JsonFlags { unescaped_unicode: false, pretty: false };
/// `json_encode($v, JSON_UNESCAPED_UNICODE)`.
const JSON_UNICODE: JsonFlags = JsonFlags { unescaped_unicode: true, pretty: false };
/// `json_encode($v, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT)`.
const JSON_UNICODE_PRETTY: JsonFlags = JsonFlags { unescaped_unicode: true, pretty: true };

/// A PHP float as `json_encode` writes it (serialize_precision = -1): shortest digits, no ".0" for whole numbers,
/// exponent form from 1e17 up and below 1e-4.
fn php_float(f: f64) -> String {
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

fn php_json(v: &Value, flags: JsonFlags) -> String {
    let mut out = String::new();
    write_json(v, flags, 0, &mut out);
    out
}

fn write_json(v: &Value, flags: JsonFlags, depth: usize, out: &mut String) {
    let newline = |out: &mut String, d: usize| {
        if flags.pretty {
            out.push('\n');
            out.push_str(&"    ".repeat(d));
        }
    };
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => match (n.as_i64(), n.as_u64(), n.as_f64()) {
            (Some(i), _, _) => out.push_str(&i.to_string()),
            (_, Some(u), _) => out.push_str(&u.to_string()),
            (_, _, Some(f)) => out.push_str(&php_float(f)),
            _ => out.push('0'),
        },
        Value::String(s) => write_json_str(s, flags, out),
        Value::Array(items) if items.is_empty() => out.push_str("[]"),
        Value::Object(map) if map.is_empty() => out.push_str("{}"),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                newline(out, depth + 1);
                write_json(item, flags, depth + 1, out);
            }
            newline(out, depth);
            out.push(']');
        }
        Value::Object(map) => {
            out.push('{');
            for (i, (key, item)) in map.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                newline(out, depth + 1);
                write_json_str(key, flags, out);
                out.push_str(if flags.pretty { ": " } else { ":" });
                write_json(item, flags, depth + 1, out);
            }
            newline(out, depth);
            out.push('}');
        }
    }
}

/// Strings as `json_encode` without `JSON_UNESCAPED_SLASHES`.
fn write_json_str(s: &str, flags: JsonFlags, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '/' => out.push_str("\\/"),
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

/* ------------------------------------------------------------ IP addresses as ext/filter sees them ------------------------------------------------------------ */

/// `_php_filter_validate_ipv4`: four decimal octets, no leading zeros.
fn parse_ipv4(s: &[u8]) -> Option<[u8; 4]> {
    let mut ip = [0u8; 4];
    let (mut i, mut n) = (0, 0);
    while i < s.len() {
        if !s[i].is_ascii_digit() {
            return None;
        }
        let leading_zero = s[i] == b'0';
        let mut m = 1;
        let mut num = (s[i] - b'0') as u32;
        i += 1;
        while i < s.len() && s[i].is_ascii_digit() {
            num = num * 10 + (s[i] - b'0') as u32;
            m += 1;
            if num > 255 || m > 3 {
                return None;
            }
            i += 1;
        }
        if leading_zero && (num != 0 || m > 1) {
            return None;
        }
        ip[n] = num as u8;
        n += 1;
        if n == 4 {
            return (i == s.len()).then_some(ip);
        }
        if i >= s.len() || s[i] != b'.' {
            return None;
        }
        i += 1;
    }
    None
}

/// `_php_filter_validate_ipv6`: the 8 groups (zeros where `::` stands) and whether it ended in an IPv4 address.
fn parse_ipv6(s: &[u8]) -> Option<([u16; 8], bool)> {
    if !s.contains(&b':') {
        return None;
    }
    let mut len = s.len();
    let mut blocks = 0usize;
    let mut has_v4 = false;
    if let Some(dot) = s.iter().position(|&c| c == b'.') {
        let mut v4 = dot;
        while v4 > 0 && s[v4 - 1] != b':' {
            v4 -= 1;
        }
        parse_ipv4(&s[v4..])?;
        len = v4;
        if len < 2 {
            return None;
        }
        if s[v4 - 2] != b':' {
            len -= 1;
        }
        blocks = 2;
        has_v4 = true;
    }
    let body = &s[..len];
    let expand = |groups: &[u16], compressed: Option<usize>| {
        let mut out = [0u16; 8];
        let total = if has_v4 { 6 } else { 8 };
        match compressed {
            None => {
                let n = groups.len().min(total);
                out[..n].copy_from_slice(&groups[..n]);
            }
            Some(pos) => {
                out[..pos].copy_from_slice(&groups[..pos]);
                let tail = &groups[pos..];
                out[total - tail.len()..total].copy_from_slice(tail);
            }
        }
        (out, has_v4)
    };
    let mut groups: Vec<u16> = Vec::new();
    let mut compressed: Option<usize> = None;
    let mut i = 0;
    while i < body.len() {
        if body[i] == b':' {
            i += 1;
            if i >= body.len() {
                return None; // cannot end in ':' without a previous ':'
            }
            if body[i] == b':' {
                if compressed.is_some() {
                    return None; // only one '::'
                }
                compressed = Some(groups.len());
                blocks += 1;
                i += 1;
                if i == body.len() {
                    return (blocks <= 8).then(|| expand(&groups, compressed));
                }
            } else if i == 1 {
                return None; // a leading ':' needs another one
            }
        }
        let (mut num, mut n) = (0u32, 0);
        while i < body.len() && body[i].is_ascii_hexdigit() {
            num = num.wrapping_mul(16).wrapping_add((body[i] as char).to_digit(16).unwrap_or(0));
            n += 1;
            i += 1;
        }
        if !(1..=4).contains(&n) {
            return None;
        }
        groups.push(num as u16);
        blocks += 1;
        if blocks > 8 {
            return None;
        }
    }
    ((compressed.is_some() && blocks <= 8) || blocks == 8).then(|| expand(&groups, compressed))
}

/// `filter_var($ip, FILTER_VALIDATE_IP)`, or with `FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE` when
/// `public_only` (PHP 8.3's ranges; an IPv6 address ending in IPv4 is never range-checked, as in PHP).
fn php_valid_ip(ip: &str, public_only: bool) -> bool {
    let b = ip.as_bytes();
    if b.contains(&b':') {
        let Some((g, has_v4)) = parse_ipv6(b) else { return false };
        if !public_only || has_v4 {
            return true;
        }
        let private = (0xfc00..=0xfdff).contains(&g[0]);
        let reserved = (g[..7].iter().all(|&x| x == 0) && g[7] <= 1)
            || g[0] == 0x5f
            || (0xfe80..=0xfebf).contains(&g[0])
            || (g[0] == 0x2001 && (g[1] == 0x0db8 || (0x0010..=0x001f).contains(&g[1])))
            || g[0] == 0x3ff3;
        !private && !reserved
    } else if b.contains(&b'.') {
        let Some(o) = parse_ipv4(b) else { return false };
        if !public_only {
            return true;
        }
        let private = o[0] == 10 || (o[0] == 172 && (16..=31).contains(&o[1])) || (o[0] == 192 && o[1] == 168);
        let reserved = o[0] == 0 || o[0] >= 240 || o[0] == 127 || (o[0] == 169 && o[1] == 254);
        !private && !reserved
    } else {
        false
    }
}

/// `filter_var($ip, FILTER_VALIDATE_IP)` (`public_only`: with `FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE`).
pub fn filter_ip(ip: &str, public_only: bool) -> bool {
    php_valid_ip(ip, public_only)
}

/// `filter_var($ip, FILTER_VALIDATE_IP[, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE]) !== false`, for other modules.
pub fn filter_valid_ip(ip: &str, public_only: bool) -> bool {
    php_valid_ip(ip, public_only)
}

/// `$_SERVER['HTTP_…']` as PHP's built-in server builds it (see `server_var`), for other modules.
pub fn php_server_var(ctx: &Ctx, var: &str) -> Option<String> {
    server_var(ctx, var)
}

/// `securityIpInCidr($ip, $cidr)`.
fn ip_in_cidr(ip: &str, cidr: &str) -> bool {
    let (ip, cidr) = (php_trim(ip), php_trim(cidr));
    let Some((subnet, bits)) = cidr.split_once('/') else { return ip == cidr };
    let bits = php_intval_str(bits);
    if !ip.contains(':') && !subnet.contains(':') {
        if let (Some(a), Some(b)) = (parse_ipv4(ip.as_bytes()), parse_ipv4(subnet.as_bytes())) {
            if !(0..=32).contains(&bits) {
                return false;
            }
            let mask: u32 = if bits == 0 { 0 } else { !((1u64 << (32 - bits)) - 1) as u32 };
            return (u32::from_be_bytes(a) & mask) == (u32::from_be_bytes(b) & mask);
        }
    }
    if parse_ipv6(ip.as_bytes()).is_some() && parse_ipv6(subnet.as_bytes()).is_some() {
        if !(0..=128).contains(&bits) {
            return false;
        }
        let (Ok(a), Ok(b)) = (ip.parse::<std::net::Ipv6Addr>(), subnet.parse::<std::net::Ipv6Addr>()) else { return false };
        let mask: u128 = if bits == 0 { 0 } else { !0u128 << (128 - bits) };
        return (u128::from(a) & mask) == (u128::from(b) & mask);
    }
    false
}

const TRUSTED_PROXY_CIDRS: &[&str] = &[
    "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "::1/128", "fc00::/7", "fe80::/10",
    "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18",
    "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
    "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22", "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32",
    "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];

/// `securityIsTrustedProxy($ip)`.
fn is_trusted_proxy(ip: &str) -> bool {
    TRUSTED_PROXY_CIDRS.iter().any(|c| ip_in_cidr(ip, c))
}

/// `$_SERVER['REMOTE_ADDR']`: the TCP peer (Caddy on loopback, which is also what PHP sees behind the gateway).
fn remote_addr(ctx: &Ctx) -> String {
    ctx.remote_addr.to_string()
}

/* ------------------------------------------------------------ headers and CSP ------------------------------------------------------------ */

/// What `parse_url()` gives for `scheme://[user[:pass]@]host[:port]…`; `None` where PHP answers `false`. Strings
/// without `scheme://` come back with no host (every caller here then rejects them, as PHP's callers do).
struct UrlParts {
    scheme: Option<String>,
    user: bool,
    pass: bool,
    host: Option<String>,
    port: Option<i64>,
    fragment: bool,
}

fn parse_url(s: &str) -> Option<UrlParts> {
    let mut parts = UrlParts { scheme: None, user: false, pass: false, host: None, port: None, fragment: false };
    let rest = match s.find(':') {
        Some(i) if i > 0 && s[..i].bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.')) => {
            parts.scheme = Some(s[..i].to_string());
            &s[i + 1..]
        }
        _ => return Some(parts),
    };
    let Some(after) = rest.strip_prefix("//") else { return Some(parts) };
    parts.fragment = after.contains('#');
    let mut auth = &after[..after.find(['/', '?', '#']).unwrap_or(after.len())];
    if let Some(at) = auth.rfind('@') {
        parts.user = true;
        parts.pass = auth[..at].contains(':');
        auth = &auth[at + 1..];
    }
    let mut host = auth;
    if !(auth.starts_with('[') && auth.ends_with(']')) {
        if let Some(c) = auth.rfind(':') {
            let port = &auth[c + 1..];
            if port.len() > 5 {
                return None;
            }
            if !port.is_empty() {
                // strtol(): optional whitespace and sign, at least one digit; what follows the digits is ignored.
                let t = port.trim_start_matches(WS);
                let digits = t.strip_prefix(['+', '-']).unwrap_or(t);
                let p = php_intval_str(t);
                if !digits.bytes().next().is_some_and(|b| b.is_ascii_digit()) || !(0..=65535).contains(&p) {
                    return None;
                }
                parts.port = Some(p);
            }
            host = &auth[..c];
        }
    }
    if host.is_empty() {
        return None;
    }
    parts.host = Some(host.to_string());
    Some(parts)
}

/// `/^[a-z0-9.-]+$/` on an already lower-cased host.
fn host_chars_ok(host: &str) -> bool {
    !host.is_empty() && host.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-')
}

/// `securityCspOrigin($url)`: exact HTTPS origins only.
fn csp_origin(url: &str) -> String {
    let Some(p) = parse_url(php_trim(url)) else { return String::new() };
    let host = p.host.as_deref().unwrap_or("").to_ascii_lowercase();
    if p.scheme.as_deref() != Some("https") || !host_chars_ok(&host) || p.user || p.pass || p.fragment {
        return String::new();
    }
    if php_valid_ip(&host, false) || host == "localhost" || host.ends_with(".internal") {
        return String::new();
    }
    let port = p.port.unwrap_or(443);
    if !(1..=65535).contains(&port) {
        return String::new();
    }
    if port == 443 { format!("https://{host}") } else { format!("https://{host}:{port}") }
}

const SHARED_CLOUD_EDGE_DEFAULT: &str = "https://azzzmfwoqcbvsfjvmqyz.supabase.co/functions/v1/hashcod-shared-cloud";

/// `securitySharedCloudEdgeUrl()`.
fn shared_cloud_edge_url() -> String {
    let configured = getenv("HASHCOD_SHARED_CLOUD_URL").filter(|v| !php_trim(v).is_empty());
    configured.as_deref().map(php_trim).unwrap_or(SHARED_CLOUD_EDGE_DEFAULT).trim_end_matches('/').to_string()
}

/// `array_values(array_unique($list))`: the first occurrence is kept.
fn unique(list: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for item in list {
        if !out.contains(&item) {
            out.push(item);
        }
    }
    out
}

/// `securityCspProviderOrigins()`.
fn csp_provider_origins(ctx: &Ctx) -> Step<Vec<String>> {
    let supabase = step!(secret(ctx, "SUPABASE_URL", ""));
    let mut origins: Vec<String> = Vec::new();
    for url in [supabase, shared_cloud_edge_url()] {
        let origin = csp_origin(&url);
        if origin.is_empty() {
            continue;
        }
        origins.push(origin.clone());
        if let Some(project) = origin.strip_prefix("https://").and_then(|h| h.strip_suffix(".supabase.co")) {
            if !project.is_empty() && project.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
                origins.push(format!("https://{project}.storage.supabase.co"));
            }
        }
    }
    Step::Go(unique(origins))
}

/// `securityCspJsdelivrScriptSources()`.
const JSDELIVR_SCRIPT_SOURCES: &str = "https://cdn.jsdelivr.net/pyodide/v0.28.3/full/ https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/ https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/ https://cdn.jsdelivr.net/npm/tesseract.js-core@v5.1.1/";

/// `securityCspConnectSources()`.
fn csp_connect_sources(providers: &[String]) -> String {
    let jsdelivr = format!("{JSDELIVR_SCRIPT_SOURCES} https://cdn.jsdelivr.net/npm/@tesseract.js-data/ https://cdn.jsdelivr.net/npm/world-atlas@2/");
    let mut sources: Vec<String> = [
        "'self'",
        "https://challenges.cloudflare.com",
        jsdelivr.as_str(),
        "https://api.github.com",
        "https://celestrak.org",
        "https://earthquake.usgs.gov",
        "https://api.wheretheiss.at",
        "https://nominatim.openstreetmap.org",
        "https://api.spacexdata.com",
        "https://tiles.openfreemap.org",
        "wss://hashcod-skill-chat-production.up.railway.app",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    sources.extend(providers.iter().cloned());
    if let Some(first) = providers.first() {
        sources.push(format!("wss://{}", first.get(8..).unwrap_or("")));
    }
    unique(sources).join(" ")
}

/// `securityCspConnectSources()` for this request (the provider origins read from its settings), for routes that print
/// their own Content-Security-Policy with it. `Php` only when a setting it reads may be in PHP's vault.
pub fn csp_connect(ctx: &Ctx) -> Step<String> {
    let providers = step!(csp_provider_origins(ctx));
    Step::Go(csp_connect_sources(&providers))
}

/// `securityDeskcommFrameSource()`.
fn deskcomm_frame_source(ctx: &Ctx) -> Step<String> {
    let raw = step!(secret(ctx, "DESKCOMM_CRM_URL", ""));
    let raw = php_trim(&raw);
    if raw.is_empty() {
        return Step::Go(String::new());
    }
    let Some(p) = parse_url(raw) else { return Step::Go(String::new()) };
    let scheme = p.scheme.unwrap_or_default().to_ascii_lowercase();
    let host = p.host.unwrap_or_default().to_ascii_lowercase();
    if !(scheme == "http" || scheme == "https") || !host_chars_ok(&host) {
        return Step::Go(String::new());
    }
    let mut origin = format!("{scheme}://{host}");
    if let Some(port) = p.port.filter(|p| (1..=65535).contains(p)) {
        origin.push_str(&format!(":{port}"));
    }
    Step::Go(origin)
}

/// `securityIsHttps()`. Behind Caddy PHP never has `$_SERVER['HTTPS']` and its `SERVER_PORT` is the PHP server's own
/// (8001), so only the forwarded headers decide.
fn is_https(ctx: &Ctx) -> bool {
    let remote = remote_addr(ctx);
    let railway = getenv("RAILWAY_ENVIRONMENT_ID").is_some_and(|v| !php_trim(&v).is_empty())
        && (remote == "127.0.0.1" || remote == "::1")
        && server_var(ctx, "HTTP_X_L8_RAILWAY_PROTO").is_some_and(|v| php_trim(&v).eq_ignore_ascii_case("https"));
    server_var(ctx, "HTTP_X_FORWARDED_PROTO").is_some_and(|v| v.eq_ignore_ascii_case("https")) || railway
}

/// A fresh `securityCspNonce()`: 18 random bytes, base64url without padding (24 characters).
fn new_nonce() -> String {
    URL_SAFE_NO_PAD.encode(random_bytes(18))
}

/// This request's CSP nonce (what `securityCspNonce()` returns), for routes that print inline
/// `<script nonce>` / `<style nonce>`. Empty until `apply_headers` has run.
pub fn csp_nonce(ctx: &Ctx) -> String {
    ctx.out
        .get_header("Content-Security-Policy")
        .and_then(|csp| csp.split("'nonce-").nth(1))
        .and_then(|rest| rest.split('\'').next())
        .unwrap_or("")
        .to_string()
}

/// `securityApplyHeaders()`, including `header_remove('X-Powered-By')`. A second call in the same request changes
/// nothing (PHP's `static $done`). `Step::Php` only when a secret it reads may be in PHP's vault.
pub fn apply_headers(ctx: &mut Ctx) -> Step<()> {
    if !csp_nonce(ctx).is_empty() {
        return Step::Go(());
    }
    let providers = step!(csp_provider_origins(ctx));
    let deskcomm = step!(deskcomm_frame_source(ctx));
    let https = is_https(ctx);
    let nonce = new_nonce();
    let csp = format!(
        "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'; form-action 'self'; \
         img-src 'self' data: blob: https://avatars.githubusercontent.com https://images.unsplash.com https://img.icons8.com https://tiles.openfreemap.org https://i.ytimg.com https://i.vimeocdn.com {providers}; \
         font-src 'self' data: https://fonts.gstatic.com; \
         style-src 'self' 'nonce-{nonce}' https://fonts.googleapis.com; \
         style-src-attr 'unsafe-inline'; \
         script-src 'self' 'nonce-{nonce}' 'wasm-unsafe-eval' https://challenges.cloudflare.com {JSDELIVR_SCRIPT_SOURCES}; \
         script-src-attr 'none'; \
         connect-src {connect}; \
         frame-src 'self' https://challenges.cloudflare.com https://apps.p.hashcodcodespace.dev https://www.youtube-nocookie.com https://player.vimeo.com{deskcomm}; \
         worker-src 'self' blob:; \
         media-src 'self' blob:;",
        providers = providers.join(" "),
        connect = csp_connect_sources(&providers),
        deskcomm = if deskcomm.is_empty() { String::new() } else { format!(" {deskcomm}") },
    );
    let out = &mut ctx.out;
    out.remove_header("X-Powered-By");
    out.header("X-Content-Type-Options", "nosniff");
    out.header("X-Frame-Options", "DENY");
    out.header("Referrer-Policy", "strict-origin-when-cross-origin");
    out.header("Permissions-Policy", "camera=(self), microphone=(), geolocation=(self), payment=(), usb=()");
    out.header("Cross-Origin-Opener-Policy", "same-origin");
    out.header("Cross-Origin-Resource-Policy", "same-origin");
    out.header("X-DNS-Prefetch-Control", "off");
    out.header("X-Permitted-Cross-Domain-Policies", "none");
    if https {
        out.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    }
    out.header("Content-Security-Policy", csp);
    out.header("Server", "l8");
    Step::Go(())
}

/* ------------------------------------------------------------ CORS ------------------------------------------------------------ */

/// `preg_match('#^https?://[a-z0-9.-]+(:\d+)?$#i', $o)` on a trimmed value.
fn cors_origin_ok(o: &str) -> bool {
    let lower = o.to_ascii_lowercase();
    let Some(rest) = lower.strip_prefix("https://").or_else(|| lower.strip_prefix("http://")) else { return false };
    let (host, port) = match rest.split_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (rest, None),
    };
    host_chars_ok(host) && port.is_none_or(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

/// `securityApplyCors()`.
pub fn apply_cors(ctx: &mut Ctx) -> Step<()> {
    let raw = step!(secret(ctx, "L8_CORS_ORIGINS", ""));
    let allow: Vec<String> = raw
        .split(',')
        .map(php_trim)
        .filter(|o| !o.is_empty() && cors_origin_ok(o))
        .map(|o| o.trim_end_matches('/').to_string())
        .collect();
    let req_origin = server_var(ctx, "HTTP_ORIGIN").map(|o| o.trim_end_matches('/').to_string()).unwrap_or_default();
    let matched = !allow.is_empty() && !req_origin.is_empty() && allow.contains(&req_origin);
    let out = &mut ctx.out;
    if matched {
        out.header("Access-Control-Allow-Origin", req_origin);
        out.header("Vary", "Origin");
        out.header("Access-Control-Allow-Credentials", "true");
        out.header("Access-Control-Expose-Headers", "Retry-After, X-L8-Request-Id");
    }
    out.header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    out.header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-L8-Tokens-Guest, X-Requested-With, X-L8-CSRF, X-L8-Admin");
    out.header("Access-Control-Max-Age", "600");
    Step::Go(())
}

/* ------------------------------------------------------------ client IP ------------------------------------------------------------ */

/// `securityClientIp()`.
pub fn client_ip(ctx: &Ctx) -> Step<String> {
    let remote = remote_addr(ctx);
    let remote = php_trim(&remote).to_string();
    let trust = step!(secret(ctx, "L8_TRUST_PROXY", "1")).to_ascii_lowercase();
    let trust_configured = !["0", "false", "no", "off"].contains(&trust.as_str());
    let on_railway = getenv("RAILWAY_ENVIRONMENT_ID").is_some_and(|v| !php_trim(&v).is_empty());
    let header = |var: &str| server_var(ctx, var).filter(|v| !php_empty(v));
    let mut candidates: Vec<String> = Vec::new();
    if trust_configured && is_trusted_proxy(&remote) {
        if on_railway && remote == "127.0.0.1" {
            // Caddy copies Railway's edge X-Real-IP into this private hop header.
            candidates.extend(header("HTTP_X_L8_RAILWAY_REAL_IP"));
        } else {
            candidates.extend(header("HTTP_CF_CONNECTING_IP"));
            if let Some(xff) = header("HTTP_X_FORWARDED_FOR") {
                let first = xff.split(',').next().unwrap_or("");
                if !php_empty(first) {
                    candidates.push(php_trim(first).to_string());
                }
            }
            candidates.extend(header("HTTP_X_REAL_IP"));
        }
    }
    if !remote.is_empty() {
        candidates.push(remote);
    }
    // PHP tries the public filter, then the plain one, and returns either way: the first valid address wins.
    for ip in &candidates {
        let ip = php_trim(ip);
        if php_valid_ip(ip, false) {
            return Step::Go(ip.to_string());
        }
    }
    Step::Go("127.0.0.1".to_string())
}

/* ------------------------------------------------------------ files under data_storage/security ------------------------------------------------------------ */

/// `mkdir($dir, 0700, true)` when missing.
fn mkdir_0700(dir: &Path) {
    if !dir.is_dir() {
        let mut b = std::fs::DirBuilder::new();
        b.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
        let _ = b.create(dir);
    }
}

/// `securityRateDir()`: `HASHCOD_SECURITY_DIR`, else `<app>/data_storage/security` (made 0700).
fn rate_dir(ctx: &Ctx) -> PathBuf {
    let dir = getenv("HASHCOD_SECURITY_DIR").filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| ctx.env.app_dir.join("data_storage/security"));
    mkdir_0700(&dir);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    dir
}

/// `securityShardPath($prefix, $safeKey)`: `shards/ab/cd/<prefix>_<28 hex>.json`.
fn shard_path(ctx: &Ctx, prefix: &str, safe_key: &str) -> PathBuf {
    let hash = sha256_hex(&format!("{prefix}_{safe_key}"));
    let dir = rate_dir(ctx).join("shards").join(&hash[0..2]).join(&hash[2..4]);
    mkdir_0700(&dir);
    dir.join(format!("{prefix}_{}.json", &hash[4..32]))
}

/// `securityIpBanPath($ip)`.
fn ban_path(ctx: &Ctx, ip: &str) -> PathBuf {
    rate_dir(ctx).join(format!("ban_{}.json", &sha256_hex(ip)[..24]))
}

/// `securityIpIsBanned($ip)`. With the shared Redis state configured another instance may hold the ban: `Step::Php`.
pub fn ip_is_banned(ctx: &Ctx, ip: &str) -> Step<bool> {
    if shared_state_configured() {
        return Step::Php;
    }
    let path = ban_path(ctx, ip);
    let Ok(raw) = std::fs::read(&path) else { return Step::Go(false) };
    let data: Value = match serde_json::from_slice(&raw) {
        Ok(v @ (Value::Object(_) | Value::Array(_))) => v,
        _ => return Step::Go(false),
    };
    let until = data.get("until").map(php_intval).unwrap_or(0);
    if until < now() {
        let _ = std::fs::remove_file(&path);
        return Step::Go(false);
    }
    Step::Go(true)
}

/// `securityIpBan($seconds, $reason, $ip)`: the same file PHP writes (`Step::Php` where PHP also writes Redis).
pub fn ip_ban(ctx: &Ctx, seconds: i64, reason: &str, ip: Option<&str>) -> Step<()> {
    if shared_state_configured() {
        return Step::Php;
    }
    let ip = match ip {
        Some(ip) => ip.to_string(),
        None => step!(client_ip(ctx)),
    };
    let t = now();
    let mut cut = reason.len().min(80);
    while !reason.is_char_boundary(cut) {
        cut -= 1; // PHP's substr() would split the character; only constant ASCII reasons are used
    }
    let payload = json!({"until": t + seconds.max(60), "reason": &reason[..cut], "at": date_c(t)});
    let _ = std::fs::write(ban_path(ctx, &ip), php_json(&payload, JSON_DEFAULT));
    Step::Go(())
}

/* ------------------------------------------------------------ sliding-window rate limit ------------------------------------------------------------ */

/// What `securityRateAllowSliding()` returns.
#[derive(Debug, Clone, PartialEq)]
pub struct RateResult {
    pub allowed: bool,
    pub count: f64,
    pub remaining: i64,
    pub retry_after: i64,
    pub challenge_required: bool,
}

/// This process's counters, kept the way APCu keeps PHP's: an increment keeps the entry's first expiry, and an entry is
/// alive while `now <= created + ttl`. Expired entries are swept once a minute.
struct Counters {
    map: HashMap<String, (i64, i64)>,
    last_sweep: i64,
}

static COUNTERS: OnceLock<Mutex<Counters>> = OnceLock::new();

fn counters() -> MutexGuard<'static, Counters> {
    COUNTERS.get_or_init(|| Mutex::new(Counters { map: HashMap::new(), last_sweep: 0 })).lock().unwrap_or_else(|p| p.into_inner())
}

/// `l8CacheInc($key, 1, $ttl)` then `l8CacheGet($prevKey)`, under one lock.
fn counter_inc_and_get(key: &str, ttl: i64, prev_key: &str, t: i64) -> (i64, i64) {
    let mut c = counters();
    if t - c.last_sweep >= 60 {
        c.map.retain(|_, (_, exp)| t <= *exp);
        c.last_sweep = t;
    }
    let curr = match c.map.get_mut(key) {
        Some((count, exp)) if t <= *exp => {
            *count += 1;
            *count
        }
        _ => {
            c.map.insert(key.to_string(), (1, t + ttl));
            1
        }
    };
    let prev = match c.map.get(prev_key) {
        Some((count, exp)) if t <= *exp => *count,
        _ => 0,
    };
    (curr, prev)
}

/// Whether `cfValidateClearanceToken($token, $ip)` could answer true. Its HMAC key is `authPepper()` when auth.php is
/// loaded (else a constant), which Rust cannot know, so a token with a well-formed signature goes to PHP. A token
/// without a 64-hex signature (like Cloudflare's own `cf_clearance` cookie) is false in PHP whatever the key.
fn clearance_may_validate(token: &str) -> bool {
    let Some((_, sig)) = php_trim(token).split_once('.') else { return false };
    sig.len() == 64 && sig.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// PHP's built-in server keeps only the first `Cookie` header, so `$_COOKIE` comes from that one.
fn first_cookie_header(ctx: &Ctx) -> String {
    server_var(ctx, "HTTP_COOKIE").unwrap_or_default()
}

/// `$_COOKIE[$name]` as PHP's built-in server sees it.
fn php_cookie(ctx: &Ctx, name: &str) -> Option<String> {
    let mut headers = hyper::HeaderMap::new();
    if let Some(v) = ctx.headers.get(hyper::header::COOKIE) {
        headers.insert(hyper::header::COOKIE, v.clone());
    }
    super::parse_cookies(&headers).remove(name)
}

/// A `cf_clearance[...]` cookie makes `$_COOKIE['cf_clearance']` an array and PHP throw a TypeError: leave it to PHP.
fn clearance_cookie_is_array(ctx: &Ctx) -> bool {
    first_cookie_header(ctx).split(';').any(|part| {
        let name = super::url_decode(part.trim_start().split('=').next().unwrap_or(""));
        name.split_once('[').is_some_and(|(base, _)| base.trim_end().replace(['.', ' '], "_") == "cf_clearance")
    })
}

/// `securityRateAllowSliding($bucket, $limit, $windowSec, $ip)`; `ip: None` means `securityClientIp()`.
pub fn rate_allow_sliding(ctx: &Ctx, bucket: &str, limit: u32, window_sec: u64, ip: Option<&str>) -> Step<RateResult> {
    rate_allow_sliding_at(ctx, bucket, limit as i64, window_sec.min(i64::MAX as u64) as i64, ip, now())
}

fn rate_allow_sliding_at(ctx: &Ctx, bucket: &str, limit: i64, window_sec: i64, ip: Option<&str>, t: i64) -> Step<RateResult> {
    if shared_state_configured() {
        return Step::Php; // the counters live in Redis
    }
    let ip = match ip {
        Some(ip) => ip.to_string(),
        None => step!(client_ip(ctx)),
    };
    let safe_bucket: String = bucket.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-')).collect();
    let safe_ip: String = ip.bytes().map(|b| if b.is_ascii_alphanumeric() || matches!(b, b':' | b'.' | b'_' | b'-') { b as char } else { '_' }).collect();

    let clearance = match server_var(ctx, "HTTP_X_CF_CLEARANCE_TOKEN") {
        Some(h) => h,
        None if clearance_cookie_is_array(ctx) => return Step::Php,
        None => php_cookie(ctx, "cf_clearance").unwrap_or_default(),
    };
    if !clearance.is_empty() && clearance_may_validate(&clearance) {
        return Step::Php; // a valid token raises the limit 5x
    }

    let window = window_sec.max(1);
    let current_window = t.div_euclid(window) * window;
    let previous_window = current_window - window;
    let elapsed = t - current_window;
    let previous_weight = (1.0 - elapsed as f64 / window as f64).clamp(0.0, 1.0);
    let curr_key = format!("rl:{safe_bucket}:{safe_ip}:{current_window}");
    let prev_key = format!("rl:{safe_bucket}:{safe_ip}:{previous_window}");
    let (curr, prev) = counter_inc_and_get(&curr_key, window * 2, &prev_key, t);
    let rate = curr as f64 + prev as f64 * previous_weight;

    let shard = shard_path(ctx, &format!("rl_{safe_bucket}"), &safe_ip);
    let state = json!({"bucket": safe_bucket, "ip": ip, "curr_window": current_window, "curr_count": curr, "rate": rate, "updated_at": t});
    let mut tmp = shard.clone().into_os_string();
    tmp.push(format!(".{}.tmp", hex(&random_bytes(4))));
    if std::fs::write(&tmp, php_json(&state, JSON_DEFAULT)).is_ok() {
        let _ = std::fs::rename(&tmp, &shard);
    }

    if rate > limit as f64 {
        return Step::Go(RateResult {
            allowed: false,
            count: rate,
            remaining: 0,
            retry_after: (window - elapsed).max(1),
            challenge_required: rate <= limit as f64 * 2.5,
        });
    }
    Step::Go(RateResult { allowed: true, count: rate, remaining: (limit - rate.ceil() as i64).max(0), retry_after: 0, challenge_required: false })
}

/* ------------------------------------------------------------ error responses ------------------------------------------------------------ */

/// A JSON error on top of the headers sent so far: status, `Content-Type`, then `extra` in PHP's order.
fn json_reply(ctx: &Ctx, status: u16, extra: &[(&str, String)], body: &Value, flags: JsonFlags) -> Reply {
    let mut r = ctx.out.clone();
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    for (n, v) in extra {
        r.header(n, v.clone());
    }
    r.body = php_json(body, flags).into_bytes();
    r
}

/// `hashcodDesktopBridgeValid()` (desktop-runtime.php).
pub fn desktop_bridge_valid(ctx: &Ctx) -> bool {
    let enabled = getenv("HASHCOD_DESKTOP").is_some_and(|v| ["1", "true", "yes", "on"].contains(&php_trim(&v).to_ascii_lowercase().as_str()));
    let remote = remote_addr(ctx);
    if !enabled || !(remote == "127.0.0.1" || remote == "::1") {
        return false;
    }
    let expected = getenv("HASHCOD_DESKTOP_ADMIN_TOKEN").map(|v| php_trim(&v).to_string()).unwrap_or_default();
    let provided = server_var(ctx, "HTTP_X_HASHCOD_DESKTOP_TOKEN").map(|v| php_trim(&v).to_string()).unwrap_or_default();
    expected.len() >= 32 && !provided.is_empty() && provided == expected
}

/// `cfTurnstileGetSiteKey()` (cloudflare-turnstile.php): the configured site key (`getenv` first, then the secret
/// files, then the vault: `Step::Php`), sanitised as many times as PHP does; empty for the desktop app's bridge.
pub fn turnstile_site_key(ctx: &Ctx) -> Step<String> {
    let s = super::env::sanitize;
    let key = match getenv("CF_TURNSTILE_SITE_KEY").map(|v| s(&v)).filter(|v| !v.is_empty()) {
        Some(v) => s(&v),
        None => {
            let v = ctx.env.value("CF_TURNSTILE_SITE_KEY");
            let v = if v.is_empty() { step!(secret(ctx, "CF_TURNSTILE_SITE_KEY", "")) } else { v };
            s(&s(&v))
        }
    };
    Step::Go(if desktop_bridge_valid(ctx) { String::new() } else { key })
}

/// `securityRateChallengeJson($retryAfter, $bucket)` with the site key `turnstile_site_key` gave.
pub fn rate_challenge_json(ctx: &Ctx, retry_after: i64, bucket: &str, site_key: &str) -> Reply {
    let body = json!({
        "ok": false,
        "error": "Rate limit exceeded - Cloudflare Turnstile verification required",
        "code": "turnstile_challenge_required",
        "challenge_required": true,
        "site_key": site_key,
        "retry_after": retry_after,
        "bucket": bucket,
    });
    json_reply(ctx, 429, &[("Retry-After", retry_after.to_string()), ("X-L8-Challenge", "turnstile".into())], &body, JSON_UNICODE_PRETTY)
}

/// `securityRateChallengeJson()` including the site key lookup.
pub fn rate_challenge(ctx: &Ctx, retry_after: i64, bucket: &str) -> Step<Reply> {
    let key = step!(turnstile_site_key(ctx));
    Step::Go(rate_challenge_json(ctx, retry_after, bucket, &key))
}

/// `gateRecord()` only feeds the abuse gate's history (PHP's APCu). Off or observing (the default), the gate never
/// changes a response (fail-open), so Rust answers without it; enforcing for a public IP, that history decides later
/// requests, so PHP must answer. (`bootstrap` already hands such requests to PHP.)
fn gate_record_needs_php(ctx: &Ctx) -> Step<bool> {
    if gate_mode() != "enforce" {
        return Step::Go(false);
    }
    let ip = step!(client_ip(ctx));
    Step::Go(!gate_is_private_ip(&ip))
}

/// `securityRateDenyJson($retryAfter)`.
pub fn rate_deny_json(ctx: &Ctx, retry_after: i64) -> Step<Reply> {
    if step!(gate_record_needs_php(ctx)) {
        return Step::Php;
    }
    let body = json!({"ok": false, "error": "Too many requests", "code": "rate_limited"});
    Step::Go(json_reply(ctx, 429, &[("Retry-After", retry_after.to_string())], &body, JSON_UNICODE))
}

/// `securityIpBannedJson()`.
pub fn ip_banned_json(ctx: &Ctx) -> Reply {
    json_reply(ctx, 403, &[("Cache-Control", "no-store".into())], &json!({"ok": false, "error": "Forbidden", "code": "ip_banned"}), JSON_UNICODE)
}

/// `securityNotFoundQuiet()`.
pub fn not_found_quiet(ctx: &Ctx) -> Step<Reply> {
    if step!(gate_record_needs_php(ctx)) {
        return Step::Php;
    }
    let mut r = ctx.out.clone();
    r.status = 404;
    r.header("Content-Type", "text/plain; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.body = b"Not Found".to_vec();
    Step::Go(r)
}

/// `securityNotFoundJson()`.
pub fn not_found_json(ctx: &Ctx) -> Reply {
    json_reply(ctx, 404, &[("Cache-Control", "no-store".into())], &json!({"ok": false, "error": "Not found"}), JSON_UNICODE)
}

/// `securityUnauthorizedJson($msg)`.
pub fn unauthorized_json(ctx: &Ctx, msg: &str) -> Reply {
    let body = json!({"ok": false, "error": msg, "code": "unauthorized"});
    json_reply(ctx, 401, &[("Cache-Control", "no-store".into()), ("WWW-Authenticate", "Bearer realm=\"l8\"".into())], &body, JSON_UNICODE)
}

/// `securityForbiddenJson($msg)`.
pub fn forbidden_json(ctx: &Ctx, msg: &str) -> Reply {
    json_reply(ctx, 403, &[("Cache-Control", "no-store".into())], &json!({"ok": false, "error": msg, "code": "forbidden"}), JSON_UNICODE)
}

/// `securityBadRequestJson($msg, $code)`.
pub fn bad_request_json(ctx: &Ctx, msg: &str, code: &str) -> Reply {
    json_reply(ctx, 400, &[], &json!({"ok": false, "error": msg, "code": code}), JSON_UNICODE)
}

/* ------------------------------------------------------------ path rules ------------------------------------------------------------ */

/// `securityIsScannerUa($ua)`.
pub fn is_scanner_ua(ua: &str) -> bool {
    const NEEDLES: &[&str] = &[
        "sqlmap", "nikto", "nmap", "masscan", "zgrab", "dirbuster", "gobuster", "wfuzz", "ffuf", "acunetix", "nessus", "openvas",
        "burpsuite", "burp ", "w3af", "havij", "appscan", "qualys", "whatweb", "wpscan", "nuclei", "httpx", "jaeles", "feroxbuster",
        "dirsearch", "libwww-perl", "scrapy", "scanner", "vulnerability", "security.scanner", "pentest",
    ];
    let ua = ua.to_ascii_lowercase();
    !ua.is_empty() && NEEDLES.iter().any(|n| ua.contains(n))
}

/// `preg_match('/\.(a|b|…)$/i', $s)`: PCRE's `$` (no D modifier) also matches before one final "\n".
fn ends_with_ext(s: &str, exts: &[&str]) -> bool {
    [s, s.strip_suffix('\n').unwrap_or(s)]
        .iter()
        .any(|s| s.rsplit_once('.').is_some_and(|(_, e)| exts.iter().any(|x| x.eq_ignore_ascii_case(e))))
}

const BLOCKED_TREES: &[&str] = &[
    "/data_storage/", "/uploads/", "/.git/", "/supabase/", "/vendor/", "/node_modules/", "/review-backend/", "/sandbox-runner/",
    "/tools/review/", "/tools/markdown-edit/", "/skill-chat/", "/mcp/", "/magpie-build/", "/minired-runtime/", "/internal/minired/",
];

/// `securityIsDeniedPath($uri)`.
pub fn is_denied_path(uri: &str) -> bool {
    const EXACT: &[&str] = &[
        "/.env", "/.env.local", "/.env.example", "/.env.production", "/composer.json", "/composer.lock", "/package.json",
        "/package-lock.json", "/dockerfile", "/docker-entrypoint.sh", "/render.yaml", "/readme.md", "/security.md", "/server.js",
        "/router.php", "/api.php", "/security.php", "/supabase.php", "/secrets.php", "/l8-html.php", "/streamlit.php",
        "/libreoffice.php", "/auth.php", "/tokens.php", "/hashcod-keys.php", "/ai-chat.php", "/opencrypt-gen.php", "/.gitignore",
        "/.dockerignore", "/.cursor", "/caddyfile", "/requirements-streamlit.txt", "/phpinfo.php", "/info.php", "/test.php", "/debug.php",
    ];
    const PREFIXES: &[&str] = &[
        "/.git/", "/.git", "/.svn/", "/.hg/", "/.idea/", "/.vscode/", "/data_storage/", "/uploads/", "/supabase/", "/vendor/",
        "/node_modules/", "/.cursor/", "/etc/secrets/", "/secrets/", "/review-backend/", "/sandbox-runner/", "/tools/review/",
        "/tools/markdown-edit/", "/skill-chat/", "/mcp/", "/magpie-build/", "/minired-runtime/", "/internal/minired/",
        "/third_party/filecodebox/",
    ];
    const EXTS: &[&str] = &[
        "env", "sql", "sqlite", "sqlite3", "bak", "old", "swp", "dist", "ini", "yml", "yaml", "toml", "lock", "log", "sh", "bash", "zsh",
        "phar", "phtml", "enc",
    ];
    let uri = format!("/{}", uri.trim_start_matches('/'));
    let lower = uri.to_ascii_lowercase();
    if EXACT.contains(&lower.as_str()) || PREFIXES.iter().any(|p| lower == p.trim_end_matches('/') || lower.starts_with(p)) {
        return true;
    }
    if !lower.starts_with("/jupyter/files/") && ends_with_ext(&lower, EXTS) {
        return true;
    }
    ends_with_ext(&lower, &["php"]) || uri.contains("..") || uri.contains('\\')
}

/// `securityIsAllowedStatic($uri)`.
pub fn is_allowed_static(uri: &str) -> bool {
    const LISTED: &[&str] = &[
        "/components/markdown/pglite.data",
        "/components/markdown/vector.tar.gz",
        "/components/translator/registry.json",
        "/components/translator/esen/model.esen.intgemm.alphas.bin",
        "/components/translator/esen/lex.50.50.esen.s2t.bin",
        "/components/translator/esen/vocab.esen.spm",
    ];
    const EXTS: &[&str] = &["svg", "png", "jpg", "jpeg", "gif", "webp", "ico", "css", "js", "mjs", "wasm", "woff", "woff2", "ttf", "map"];
    let uri = format!("/{}", uri.trim_start_matches('/'));
    if uri == "/" {
        return false;
    }
    if LISTED.contains(&uri.as_str()) {
        return true;
    }
    if !ends_with_ext(&uri, EXTS) {
        return false;
    }
    let lower = uri.to_ascii_lowercase();
    !BLOCKED_TREES.iter().any(|b| lower.starts_with(b))
}

/// `securityIsProbePath($uri)`.
pub fn is_probe_path(uri: &str) -> bool {
    const PROBES: &[&str] = &[
        "/wp-admin", "/wp-login.php", "/wordpress", "/xmlrpc.php", "/phpmyadmin", "/pma", "/adminer", "/admin", "/administrator",
        "/.aws", "/server-status", "/server-info", "/actuator", "/cgi-bin", "/shell", "/manager/html", "/solr", "/jenkins", "/console",
        "/.DS_Store", "/backup", "/bak", "/old", "/tmp", "/temp", "/config.json", "/web.config", "/crossdomain.xml",
    ];
    let uri = format!("/{}", uri.trim_start_matches('/')).to_ascii_lowercase();
    PROBES.iter().any(|p| uri == *p || uri.starts_with(&format!("{p}/")))
}

/* ------------------------------------------------------------ abuse gate and threat intel ------------------------------------------------------------ */

/// `gateMode()` (abuse-gate.php).
fn gate_mode() -> String {
    let m = getenv("L8_ABUSE_GATE").unwrap_or_default().to_ascii_lowercase();
    if ["off", "observe", "enforce"].contains(&m.as_str()) { m } else { "observe".to_string() }
}

/// `gateIsPrivateIp($ip)`.
fn gate_is_private_ip(ip: &str) -> bool {
    let ip = php_trim(ip);
    ip.is_empty() || !php_valid_ip(ip, false) || !php_valid_ip(ip, true)
}

/// `threatIntelIsPrivateIp($ip)`.
fn threat_is_private_ip(ip: &str) -> bool {
    let ip = php_trim(ip);
    if ip.is_empty() || ip == "127.0.0.1" || ip == "::1" || ip == "localhost" || !php_valid_ip(ip, true) {
        return true;
    }
    ["100.64.0.0/10", "169.254.0.0/16", "192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4"].iter().any(|c| ip_in_cidr(ip, c))
}

/// `threatIntelIsHoneypot($uri)`.
pub fn is_honeypot(uri: &str) -> bool {
    const EXACT: &[&str] = &[
        "/api/honeypot/actuator", "/api/honeypot/debug", "/api/honeypot/eval", "/api/honeypot/phpinfo", "/api/honeypot/credentials",
        "/api/admin/debug", "/api/admin/config.json", "/api/admin/dump", "/api/admin/database.sql", "/.env", "/.env.local",
        "/.env.production", "/.env.stage", "/.aws/credentials", "/.aws/config", "/.git/config", "/.git/head", "/wp-admin/install.php",
        "/phpmyadmin/index.php", "/administrator/index.php", "/actuator/env", "/actuator/health",
    ];
    let lower = format!("/{}", uri.trim_start_matches('/')).to_ascii_lowercase();
    EXACT.contains(&lower.as_str()) || lower.starts_with("/api/honeypot/") || lower.starts_with("/api/admin/debug/")
}

/// `threatIntelCheckIp($ip)` where Rust can answer it: private addresses are always allowed; a public one is answered
/// from the reputation cache file PHP writes next to its APCu copy (`data_storage/security/threat_cache/`) while it is
/// valid. Otherwise PHP would ask the reputation providers over the network: `Step::Php`.
fn threat_check(ctx: &Ctx, ip: &str) -> Step<Value> {
    let ip = php_trim(ip);
    if threat_is_private_ip(ip) {
        return Step::Go(json!({"status": "ALLOW", "score": 0, "source": "local_whitelist"}));
    }
    let hash = sha256_hex(&format!("threat_ip_{ip}"));
    let path = ctx.env.app_dir.join("data_storage/security/threat_cache").join(&hash[0..2]).join(&hash[2..4]).join(format!("ip_{}.json", &hash[4..32]));
    let Ok(raw) = std::fs::read(&path) else { return Step::Php };
    let decoded: Value = match serde_json::from_slice(&raw) {
        Ok(v @ (Value::Object(_) | Value::Array(_))) => v,
        _ => return Step::Php,
    };
    match decoded.get("expires_at") {
        Some(exp) if !exp.is_null() && php_intval(exp) > now() => Step::Go(decoded),
        _ => Step::Php,
    }
}

/// `$array[$key] ?? $default`.
fn get_or(v: &Value, key: &str, default: Value) -> Value {
    v.get(key).filter(|x| !x.is_null()).cloned().unwrap_or(default)
}

/* ------------------------------------------------------------ bootstrap ------------------------------------------------------------ */

/// `preg_match('/^Bearer\s+hck_[a-f0-9]{48}$/D', trim($authorization))`.
fn is_integrator_bearer(auth: &str) -> bool {
    let Some(rest) = php_trim(auth).strip_prefix("Bearer") else { return false };
    let key = rest.trim_start_matches(WS);
    key.len() < rest.len() && key.strip_prefix("hck_").is_some_and(|k| k.len() == 48 && k.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

/// `securityBootstrap($mode)` for 'api' and 'web': headers, CORS, request id, then the entry checks in PHP's order.
/// `Step::Go(())`: PHP would go on to the route (with the headers now in `ctx.out`); `Step::Halt`: the response PHP
/// would send and exit with.
pub fn bootstrap(ctx: &mut Ctx, mode: &str) -> Step<()> {
    if shared_state_configured() {
        return Step::Php; // bans and rate counters are shared through Redis
    }
    let uri = ctx.path.clone();
    if uri.starts_with("//") {
        return Step::Php; // parse_url() reads "//x/y" as a host and a path; such requests stay in PHP
    }
    step!(apply_headers(ctx));
    step!(apply_cors(ctx));
    ctx.out.header("X-L8-Request-Id", hex(&random_bytes(8)));

    let ip = step!(client_ip(ctx));
    let api = mode == "api";
    let admin_device = uri.starts_with("/api/admin-device/");

    if is_honeypot(&uri) {
        return Step::Php; // the trap's bans, telemetry and randomised decoy stay in PHP
    }

    // The abuse gate (gateEnter) keeps its history in PHP's per-process APCu. Enforcing for a public IP, its decision
    // depends on that history: PHP answers. Off, or observing (the default), it never changes the response.
    if gate_mode() == "enforce" && !gate_is_private_ip(&ip) {
        return Step::Php;
    }

    if step!(ip_is_banned(ctx, &ip)) {
        return Step::Halt(if api { ip_banned_json(ctx) } else { step!(not_found_quiet(ctx)) });
    }

    let threat = step!(threat_check(ctx, &ip));
    let status = get_or(&threat, "status", json!("ALLOW"));
    if status == "BLOCK" {
        if !api {
            return Step::Halt(step!(not_found_quiet(ctx)));
        }
        let body = json!({
            "ok": false,
            "error": "Access denied: High threat reputation score detected",
            "code": "ip_reputation_blocked",
            "threat_score": get_or(&threat, "score", json!(100)),
            "source": get_or(&threat, "source", json!("threat_intel")),
        });
        return Step::Halt(json_reply(ctx, 403, &[("Cache-Control", "no-store".into())], &body, JSON_UNICODE));
    } else if status == "CHALLENGE" && !admin_device {
        let res = step!(rate_allow_sliding(ctx, "threat_challenge", 10, 60, Some(&ip)));
        if !res.allowed {
            let retry = if res.retry_after != 0 { res.retry_after } else { 30 };
            return Step::Halt(step!(rate_challenge(ctx, retry, "threat_reputation")));
        }
    }

    if is_scanner_ua(&server_var(ctx, "HTTP_USER_AGENT").unwrap_or_default()) {
        let res = step!(rate_allow_sliding(ctx, "scanner_ua", 15, 60, None));
        if !res.allowed {
            step!(ip_ban(ctx, 3600, "scanner", None));
            return Step::Halt(if api { step!(rate_deny_json(ctx, 120)) } else { step!(not_found_quiet(ctx)) });
        }
        if mode == "web"
            && uri != "/"
            && !uri.starts_with("/api/")
            && !is_allowed_static(&uri)
            && uri != "/favicon.ico"
            && (is_probe_path(&uri) || is_denied_path(&uri))
        {
            return Step::Halt(step!(not_found_quiet(ctx)));
        }
    }

    if is_denied_path(&uri) {
        return Step::Halt(if api { not_found_json(ctx) } else { step!(not_found_quiet(ctx)) });
    }
    if is_probe_path(&uri) && !uri.starts_with("/api/") {
        return Step::Halt(step!(not_found_quiet(ctx)));
    }

    // Windows Hello / WebAuthn: isolated buckets, and deliberately no Turnstile.
    if admin_device {
        let (limit, bucket) = match &uri["/api/admin-device/".len()..] {
            "status" => (180, "status"),
            "challenge" => (20, "challenge"),
            "verify" => (20, "verify"),
            "key" => (20, "key"),
            "key-challenge" => (20, "key_challenge"),
            "authorize" => (60, "authorize"),
            "logout" => (30, "logout"),
            _ => (30, "other"),
        };
        let res = step!(rate_allow_sliding(ctx, &format!("admin_device_{bucket}"), limit, 60, Some(&ip)));
        if !res.allowed {
            return Step::Halt(step!(rate_deny_json(ctx, res.retry_after)));
        }
        return Step::Go(());
    }

    // Turnstile config/verify: their own bounded limit, never a nested challenge.
    if ["/api/cloudflare/turnstile/config", "/api/cloudflare/config", "/api/cloudflare/turnstile/verify"].contains(&uri.as_str()) {
        let (bucket, limit) = if uri == "/api/cloudflare/turnstile/verify" { ("turnstile_verify", 30) } else { ("turnstile_config", 180) };
        let res = step!(rate_allow_sliding(ctx, bucket, limit, 60, Some(&ip)));
        if !res.allowed {
            return Step::Halt(step!(rate_deny_json(ctx, res.retry_after)));
        }
        return Step::Go(());
    }

    if uri.starts_with("/api/forms-library/") && ctx.method.as_str() == "GET" {
        return Step::Go(());
    }
    if uri == "/api/hashcod-craft" {
        return Step::Go(());
    }
    if uri == "/api/constancia/public/verify-batch" && is_integrator_bearer(&server_var(ctx, "HTTP_AUTHORIZATION").unwrap_or_default()) {
        return Step::Go(());
    }
    for (path, bucket, limit) in [("/api/admin/opencriptg-gate", "opencriptg_gate", 1800), ("/api/admin/consigna", "consigna_admin", 900)] {
        if uri == path {
            let res = step!(rate_allow_sliding(ctx, bucket, limit, 60, Some(&ip)));
            if !res.allowed {
                return Step::Halt(step!(rate_deny_json(ctx, res.retry_after)));
            }
            return Step::Go(());
        }
    }

    // Adaptive API limit with a Turnstile challenge.
    if api || uri.starts_with("/api/") {
        for (bucket, limit, window) in [("api_global", 120u32, 60u64), ("api_ip_burst", 40, 10)] {
            let res = step!(rate_allow_sliding(ctx, bucket, limit, window, None));
            if !res.allowed {
                if res.challenge_required {
                    return Step::Halt(step!(rate_challenge(ctx, res.retry_after, bucket)));
                }
                return Step::Halt(step!(rate_deny_json(ctx, res.retry_after)));
            }
        }
    }
    Step::Go(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::{IpAddr, TcpListener, TcpStream};
    use std::process::{Child, Command, Stdio};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use hyper::header::{HeaderName, HeaderValue};
    use hyper::{HeaderMap, Method};

    use crate::core::env::Env;

    /* ---------------------------------------------------------- shared test plumbing ---------------------------------------------------------- */

    /// Every variable this module reads. Tests change the process environment, so they run one at a time.
    const ENV_VARS: &[&str] = &[
        "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SECURITY_DIR", "HASHCOD_CACHE_DIR",
        "HASHCOD_SHARED_CLOUD_URL", "SUPABASE_URL", "DESKCOMM_CRM_URL", "L8_CORS_ORIGINS", "L8_TRUST_PROXY", "CF_TURNSTILE_SITE_KEY",
        "HASHCOD_DESKTOP", "HASHCOD_DESKTOP_ADMIN_TOKEN", "HASHCOD_STATE_DATABASE_URL", "HASHCOD_SEAL_DATABASE_URL", "L8_GATE_TRACE",
    ];
    static ENV_LOCK: Mutex<()> = Mutex::new(());
    type Pairs<'a> = &'a [(&'a str, &'a str)];
    static SEQ: AtomicUsize = AtomicUsize::new(0);

    fn lock() -> MutexGuard<'static, ()> {
        ENV_LOCK.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn set_env(env: &[(&str, &str)]) {
        for v in ENV_VARS {
            std::env::remove_var(v);
        }
        for (k, v) in env {
            std::env::set_var(k, v);
        }
    }

    fn work_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/security-parity")
    }

    /// A scratch directory removed when the test ends.
    struct Scratch(PathBuf);
    impl Scratch {
        fn new() -> Scratch {
            let p = work_root().join(format!("run-{}-{}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst)));
            std::fs::create_dir_all(&p).unwrap();
            Scratch(p)
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn ctx_at(app_dir: &Path, method: &str, target: &str, headers: &[(&str, &str)], remote: &str) -> Ctx {
        let mut map = HeaderMap::new();
        for (n, v) in headers {
            map.append(HeaderName::from_bytes(n.as_bytes()).unwrap(), HeaderValue::from_str(v).unwrap());
        }
        let (path, query) = target.split_once('?').unwrap_or((target, ""));
        Ctx {
            method: Method::from_bytes(method.as_bytes()).unwrap(),
            path: path.to_string(),
            query: query.to_string(),
            cookies: crate::core::parse_cookies(&map),
            headers: map,
            remote_addr: remote.parse::<IpAddr>().unwrap(),
            body: Vec::new(),
            out: Reply::new(),
            env: Arc::new(Env { app_dir: app_dir.to_path_buf(), secrets_dir: work_root().join("no-secrets") }),
        }
    }

    fn ctx(target: &str, headers: &[(&str, &str)], remote: &str) -> Ctx {
        ctx_at(&work_root().join("no-app"), "GET", target, headers, remote)
    }

    fn header_lines(r: &Reply) -> Vec<String> {
        r.headers.iter().map(|(n, v)| format!("{n}: {v}")).collect()
    }

    /// The per-request random values (CSP nonce, request id) differ by design.
    fn normalize(lines: &[String]) -> Vec<String> {
        lines
            .iter()
            .map(|l| {
                let mut l = l.clone();
                while let Some(i) = l.find("'nonce-") {
                    let end = l[i + 7..].find('\'').map(|e| i + 7 + e).unwrap_or(l.len());
                    assert_eq!(end - (i + 7), 24, "nonce length in {l}");
                    l.replace_range(i..end, "<NONCE>");
                }
                if let Some(id) = l.strip_prefix("X-L8-Request-Id: ") {
                    assert!(id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit()), "request id {id}");
                    l = "X-L8-Request-Id: <ID>".to_string();
                }
                l
            })
            .collect()
    }

    /* ---------------------------------------------------------- unit tests ---------------------------------------------------------- */

    #[test]
    fn php_helpers() {
        assert_eq!(php_trim(" \t\x0Bx \0\n"), "x");
        assert_eq!(php_intval_str("  42abc"), 42);
        assert_eq!(php_intval_str("-7"), -7);
        assert_eq!(php_intval_str("abc"), 0);
        assert_eq!(php_intval(&json!("1.9e3")), 1900);
        assert_eq!(php_intval(&json!(12.7)), 12);
        assert_eq!(php_intval(&json!(true)), 1);
        assert_eq!(date_c(0), "1970-01-01T00:00:00+00:00");
        assert_eq!(date_c(951782400), "2000-02-29T00:00:00+00:00");
        assert_eq!(date_c(1797700000), "2026-12-19T17:06:40+00:00"); // php -r 'echo date("c", 1797700000);'
        for (f, s) in [(1.0, "1"), (100.0, "100"), (2.5, "2.5"), (1e15, "1000000000000000"), (1e17, "1.0e+17"), (1.5e-5, "1.5e-5"), (0.0001, "0.0001"), (-0.0, "-0"), (1.0 / 3.0, "0.3333333333333333")] {
            assert_eq!(php_float(f), s, "{f}");
        }
        let v = json!({"a": "x/é\u{2028}", "b": [], "c": {}, "d": [1, 2.5]});
        assert_eq!(php_json(&v, JSON_DEFAULT), r#"{"a":"x\/\u00e9\u2028","b":[],"c":{},"d":[1,2.5]}"#);
        assert_eq!(php_json(&v, JSON_UNICODE), "{\"a\":\"x\\/é\\u2028\",\"b\":[],\"c\":{},\"d\":[1,2.5]}");
        assert_eq!(php_json(&json!({"a": 1, "b": [true]}), JSON_UNICODE_PRETTY), "{\n    \"a\": 1,\n    \"b\": [\n        true\n    ]\n}");
    }

    /// Expected values printed by PHP 8.3: `filter_var($ip, FILTER_VALIDATE_IP)` and with NO_PRIV|NO_RES.
    #[test]
    fn ip_validation_matches_php_table() {
        let table: &[(&str, bool, bool)] = &[
            ("::1", true, false), ("::", true, false), ("::2", true, true), ("::ffff:10.0.0.1", true, true), ("fc00::1", true, false),
            ("fdff::1", true, false), ("fe80::1", true, false), ("febf::1", true, false), ("fec0::1", true, true), ("5f00::1", true, true),
            ("5f::1", true, false), ("2001:db8::1", true, false), ("2001:10::1", true, false), ("2001:20::1", true, true), ("3ff3::1", true, false),
            ("1:2:3:4:5:6:7::", true, true), ("::1:2:3:4:5:6:7", true, true), ("1:2:3:4:5:6:7:8:9", false, false), ("1.2.3.4", true, true),
            ("01.2.3.4", false, false), ("0.0.0.0", true, false), ("255.255.255.255", true, false), ("256.1.1.1", false, false),
            ("1.2.3", false, false), ("1.2.3.4.", false, false), ("::1.2.3.4", true, true), ("1:2:3:4:5:6:1.2.3.4", true, true),
            ("1:2:3:4:5:6:7:1.2.3.4", false, false), (":1::2", false, false), ("1::2::3", false, false), ("00001::1", false, false),
            ("fe80::1%eth0", false, false), ("[::1]", false, false), (" 1.2.3.4", false, false), ("100.64.0.1", true, true),
            ("169.254.1.1", true, false), ("172.16.0.1", true, false), ("172.32.0.1", true, true), ("127.0.0.1", true, false),
            ("0.1.2.3", true, false), ("224.0.0.1", true, true), ("0:0:0:0:0:0:0:1", true, false), ("fc00::1.2.3.4", true, true),
            ("::ffff:1.2.3.4:1", false, false), ("1:2:3:4:5:6:7:8::", false, false), ("1::", true, true), ("1:", false, false),
            ("::1:", false, false), ("g::1", false, false), ("::01.2.3.4", false, false), ("1.2.3.4:5", false, false),
        ];
        for (ip, valid, public) in table {
            assert_eq!(php_valid_ip(ip, false), *valid, "valid {ip}");
            assert_eq!(php_valid_ip(ip, true), *public, "public {ip}");
        }
    }

    #[test]
    fn cidr_and_private_ranges() {
        assert!(ip_in_cidr("104.16.5.5", "104.16.0.0/13"));
        assert!(!ip_in_cidr("104.24.0.1", "104.16.0.0/13"));
        assert!(ip_in_cidr("2606:4700:10::1", "2606:4700::/32"));
        assert!(!ip_in_cidr("1.2.3.4", "::1/128"));
        assert!(ip_in_cidr("1.2.3.4", "1.2.3.4"));
        assert!(ip_in_cidr("9.9.9.9", "0.0.0.0/0"));
        assert!(is_trusted_proxy("127.0.0.1") && is_trusted_proxy("::1") && is_trusted_proxy("162.158.1.1") && !is_trusted_proxy("8.8.8.8"));
        assert!(threat_is_private_ip("100.64.1.1") && threat_is_private_ip("203.0.113.9") && !threat_is_private_ip("8.8.8.8"));
        assert!(gate_is_private_ip("10.1.1.1") && gate_is_private_ip("junk") && !gate_is_private_ip("100.64.1.1"));
    }

    #[test]
    fn url_origins() {
        assert_eq!(csp_origin(" https://ABC.supabase.co/x "), "https://abc.supabase.co");
        assert_eq!(csp_origin("https://abc.supabase.co:443"), "https://abc.supabase.co");
        assert_eq!(csp_origin("https://abc.example:8443/p"), "https://abc.example:8443");
        for bad in ["http://abc.example", "HTTPS://abc.example", "https://u@abc.example", "https://abc.example#f", "https://1.2.3.4", "https://localhost", "https://db.internal", "https://abc.example:99999", "https://abc.example:0", "abc.example", "https://"] {
            assert_eq!(csp_origin(bad), "", "{bad}");
        }
        assert!(cors_origin_ok("https://App.Example.com:8443") && !cors_origin_ok("https://a.com/") && !cors_origin_ok("ftp://a.com") && !cors_origin_ok("https://a.com:"));
        assert!(is_integrator_bearer(&format!(" Bearer \thck_{} ", "a".repeat(48))));
        assert!(!is_integrator_bearer(&format!("Bearerhck_{}", "a".repeat(48))) && !is_integrator_bearer(&format!("Bearer hck_{}", "A".repeat(48))));
        assert!(clearance_may_validate(&format!("abc.{}", "0f".repeat(32))));
        assert!(!clearance_may_validate("Ab3.1700000000-1.2.1.1-xyz") && !clearance_may_validate("nodot"));
    }

    #[test]
    fn server_vars_follow_phps_builtin_server() {
        let c = ctx("/", &[("x-forwarded-for", "1.1.1.1"), ("x_real_ip", "9.9.9.9"), ("X-Forwarded-For", "2.2.2.2"), ("x-real-ip", "8.8.8.8")], "127.0.0.1");
        assert_eq!(server_var(&c, "HTTP_X_FORWARDED_FOR").as_deref(), Some("1.1.1.1"));
        assert_eq!(server_var(&c, "HTTP_X_REAL_IP").as_deref(), Some("8.8.8.8"));
        assert_eq!(server_var(&c, "HTTP_ORIGIN"), None);
    }

    #[test]
    fn nonce_is_reused_and_headers_are_applied_once() {
        let _g = lock();
        set_env(&[]);
        let mut c = ctx("/", &[], "127.0.0.1");
        c.out.header("X-Powered-By", "PHP/8.3");
        assert!(matches!(apply_headers(&mut c), Step::Go(())));
        let nonce = csp_nonce(&c);
        assert_eq!(nonce.len(), 24);
        assert!(nonce.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'));
        let before = c.out.headers.clone();
        assert!(matches!(apply_headers(&mut c), Step::Go(())));
        assert_eq!(c.out.headers, before);
        assert!(c.out.get_header("X-Powered-By").is_none());
        assert_eq!(c.out.get_header("Server"), Some("l8"));
        assert_ne!(csp_nonce(&ctx_with_headers_applied()), nonce, "a fresh nonce per request");
    }

    fn ctx_with_headers_applied() -> Ctx {
        let mut c = ctx("/", &[], "127.0.0.1");
        let _ = apply_headers(&mut c);
        c
    }

    #[test]
    fn sliding_window_maths() {
        let _g = lock();
        let s = Scratch::new();
        set_env(&[("HASHCOD_SECURITY_DIR", s.0.to_str().unwrap())]);
        let c = ctx("/", &[], "127.0.0.1");
        let bucket = format!("unit_{}", SEQ.fetch_add(1, Ordering::SeqCst));
        let t0: i64 = 1_800_000_000; // a multiple of 60: the start of a window
        let r = |t: i64| match rate_allow_sliding_at(&c, &bucket, 3, 60, Some("8.8.8.8"), t) {
            Step::Go(r) => r,
            _ => panic!("no step"),
        };
        assert_eq!(r(t0), RateResult { allowed: true, count: 1.0, remaining: 2, retry_after: 0, challenge_required: false });
        r(t0 + 1);
        r(t0 + 2);
        let denied = r(t0 + 10);
        assert_eq!(denied, RateResult { allowed: false, count: 4.0, remaining: 0, retry_after: 50, challenge_required: true });
        // Next window, 15 s in: the previous window's 4 hits weigh 0.75.
        let next = r(t0 + 75);
        assert_eq!(next.count, 1.0 + 4.0 * 0.75);
        assert!(!next.allowed && next.retry_after == 45);
        // Far past rate 2.5x the limit, no challenge any more.
        for i in 0..8 {
            r(t0 + 76 + i);
        }
        assert!(!r(t0 + 90).challenge_required);
        // Two windows later everything has expired.
        assert_eq!(r(t0 + 300).count, 1.0);
        // The shard file PHP writes, in json_encode's format.
        let shard = std::fs::read_to_string(shard_path(&c, &format!("rl_{bucket}"), "8.8.8.8")).unwrap();
        assert_eq!(shard, format!(r#"{{"bucket":"{bucket}","ip":"8.8.8.8","curr_window":{},"curr_count":1,"rate":1,"updated_at":{}}}"#, t0 + 300, t0 + 300));
    }

    #[test]
    fn rate_keys_are_sanitised_and_redis_or_clearance_go_to_php() {
        let _g = lock();
        let s = Scratch::new();
        set_env(&[("HASHCOD_SECURITY_DIR", s.0.to_str().unwrap())]);
        let c = ctx("/", &[], "127.0.0.1");
        let t = 1_800_000_030;
        let Step::Go(a) = rate_allow_sliding_at(&c, "we ird/b", 5, 60, Some("1.2.3.4/é"), t) else { panic!() };
        let Step::Go(b) = rate_allow_sliding_at(&c, "weirdb", 5, 60, Some("1.2.3.4___"), t) else { panic!() };
        assert_eq!((a.count, b.count), (1.0, 2.0), "same sanitised key");
        let token = format!("eyJ.{}", "ab".repeat(32));
        let with_token = ctx("/", &[("x-cf-clearance-token", &token)], "127.0.0.1");
        assert!(matches!(rate_allow_sliding_at(&with_token, "x", 5, 60, Some("1.1.1.1"), t), Step::Php));
        let cookie = format!("cf_clearance={token}");
        assert!(matches!(rate_allow_sliding_at(&ctx("/", &[("cookie", &cookie)], "127.0.0.1"), "x", 5, 60, Some("1.1.1.1"), t), Step::Php));
        assert!(matches!(rate_allow_sliding_at(&ctx("/", &[("cookie", "cf_clearance[a]=1")], "127.0.0.1"), "x", 5, 60, Some("1.1.1.1"), t), Step::Php));
        let cf_own = ctx("/", &[("cookie", "cf_clearance=Ab3.1700000000-1.2.1.1-xyz")], "127.0.0.1");
        assert!(matches!(rate_allow_sliding_at(&cf_own, "x", 5, 60, Some("1.1.1.1"), t), Step::Go(_)));
        set_env(&[("REDIS_URL", "redis://localhost:6379")]);
        assert!(matches!(rate_allow_sliding_at(&c, "x", 5, 60, Some("1.1.1.1"), t), Step::Php));
        assert!(matches!(ip_is_banned(&c, "1.1.1.1"), Step::Php));
        let mut c2 = ctx("/api/x", &[], "127.0.0.1");
        assert!(matches!(bootstrap(&mut c2, "api"), Step::Php));
    }

    #[test]
    fn secrets_in_phps_vault_send_the_request_to_php() {
        let _g = lock();
        set_env(&[]);
        let app = Scratch::new();
        std::fs::create_dir_all(app.0.join("data_storage/security")).unwrap();
        // A well-formed blob with no master key anywhere: PHP would create a key file, so Rust cannot know the secrets.
        std::fs::write(app.0.join("data_storage/security/vault.enc"), "l8v1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA==:YWJj").unwrap();
        let mut c = ctx_at(&app.0, "GET", "/api/x", &[], "127.0.0.1");
        assert!(matches!(apply_headers(&mut c), Step::Php));
        assert!(matches!(apply_cors(&mut c), Step::Php));
        assert!(matches!(client_ip(&c), Step::Php));
        assert!(matches!(turnstile_site_key(&c), Step::Php));
        assert!(matches!(bootstrap(&mut c, "api"), Step::Php));
        set_env(&[("SUPABASE_URL", "https://p.supabase.co"), ("DESKCOMM_CRM_URL", "https://crm.example"), ("L8_TRUST_PROXY", "1"), ("L8_CORS_ORIGINS", "https://a.example"), ("CF_TURNSTILE_SITE_KEY", "k")]);
        let mut c = ctx_at(&app.0, "GET", "/api/x", &[], "127.0.0.1");
        assert!(matches!(apply_headers(&mut c), Step::Go(())));
        assert!(matches!(client_ip(&c), Step::Go(_)));
        assert!(matches!(turnstile_site_key(&c), Step::Go(k) if k == "k"));
        set_env(&[]);
    }

    #[test]
    fn counters_expire_like_apcu() {
        let key = format!("k{}", SEQ.fetch_add(1, Ordering::SeqCst));
        assert_eq!(counter_inc_and_get(&key, 10, "none", 100), (1, 0));
        assert_eq!(counter_inc_and_get(&key, 10, "none", 110), (2, 0), "alive while now <= created + ttl");
        assert_eq!(counter_inc_and_get(&key, 10, "none", 111), (1, 0), "an increment does not extend the ttl");
    }

    /* ---------------------------------------------------------- parity with PHP ---------------------------------------------------------- */

    const HARNESS: &str = r#"<?php
header_remove('X-Powered-By');
$__spec = json_decode($_SERVER['HTTP_X_TEST_SPEC'] ?? '{}', true) ?: [];
unset($_SERVER['HTTP_X_TEST_SPEC']);
if (isset($__spec['remote'])) $_SERVER['REMOTE_ADDR'] = $__spec['remote'];
$GLOBALS['__t'] = ['done' => false, 'result' => null];
ob_start();
register_shutdown_function(function () {
    $body = '';
    while (ob_get_level() > 0) $body = ob_get_clean() . $body;
    $out = ['status' => http_response_code(), 'headers' => headers_list(), 'body' => $body, 'exited' => !$GLOBALS['__t']['done'],
        'result' => $GLOBALS['__t']['result'], 'time' => $_SERVER['REQUEST_TIME'], 'time_end' => time()];
    header_remove();
    http_response_code(200);
    header('Content-Type: application/json');
    echo json_encode($out, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
});
require __DIR__ . '/security.php';
$s = $__spec;
$r = null;
switch ($s['action'] ?? '') {
    case 'headers': securityApplyHeaders(); securityApplyHeaders(); $r = securityCspNonce(); break;
    case 'cors': securityApplyCors(); break;
    case 'clientip': $r = securityClientIp(); break;
    case 'banned': $r = securityIpIsBanned($s['ip']); break;
    case 'ban': securityIpBan($s['seconds'], $s['reason'], $s['ip']); $r = file_get_contents(securityIpBanPath($s['ip'])); break;
    case 'rate':
        $r = ['start' => time(), 'results' => []];
        for ($i = 0; $i < $s['n']; $i++) $r['results'][] = securityRateAllowSliding($s['bucket'], $s['limit'], $s['window'], $s['ip'] ?? null);
        $r['end'] = time();
        $ip = $s['ip'] ?? securityClientIp();
        $r['shard'] = file_get_contents(securityShardPath('rl_' . preg_replace('/[^a-zA-Z0-9_-]/', '', $s['bucket']), preg_replace('/[^a-zA-Z0-9:._-]/', '_', $ip)));
        break;
    case 'filter':
        foreach ($s['ips'] as $ip) $r[] = [filter_var($ip, FILTER_VALIDATE_IP) !== false, filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false,
            securityIsTrustedProxy($ip), threatIntelIsPrivateIp($ip), gateIsPrivateIp($ip)];
        break;
    case 'paths':
        foreach ($s['paths'] as $p) $r[] = [securityIsDeniedPath($p), securityIsAllowedStatic($p), securityIsProbePath($p), threatIntelIsHoneypot($p), securityIsScannerUa($p)];
        break;
    case 'challenge': securityRateChallengeJson($s['retry'], $s['bucket']); break;
    case 'responders':
        $which = $s['which'];
        if ($which === 'banned') securityIpBannedJson();
        if ($which === 'notfound') securityNotFoundJson();
        if ($which === 'quiet') securityNotFoundQuiet();
        if ($which === 'deny') securityRateDenyJson(42);
        if ($which === 'unauth') securityUnauthorizedJson('Se requiere sesión');
        if ($which === 'forbidden') securityForbiddenJson('No/pasa');
        if ($which === 'bad') securityBadRequestJson('Mal', 'bad_x');
        break;
    case 'bootstrap': securityBootstrap($s['mode']); echo 'PASSED'; break;
}
$GLOBALS['__t']['done'] = true;
$GLOBALS['__t']['result'] = $r;
"#;

    fn php_available() -> bool {
        Command::new("php").arg("-v").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
    }

    /// A copy of the repo's PHP files (and config/) so PHP's `__DIR__/data_storage` is a scratch directory too.
    fn app_copy() -> &'static PathBuf {
        static APP: OnceLock<PathBuf> = OnceLock::new();
        APP.get_or_init(|| {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
            let app = work_root().join(format!("app-{}", std::process::id()));
            if let Ok(entries) = std::fs::read_dir(work_root()) {
                for e in entries.flatten() {
                    if e.file_name().to_string_lossy().starts_with("app-") {
                        let _ = std::fs::remove_dir_all(e.path());
                    }
                }
            }
            std::fs::create_dir_all(app.join("config")).unwrap();
            for e in std::fs::read_dir(&root).unwrap().flatten() {
                let name = e.file_name();
                if name.to_string_lossy().ends_with(".php") && e.path().is_file() {
                    std::fs::copy(e.path(), app.join(&name)).unwrap();
                }
            }
            for e in std::fs::read_dir(root.join("config")).unwrap().flatten() {
                if e.path().is_file() {
                    std::fs::copy(e.path(), app.join("config").join(e.file_name())).unwrap();
                }
            }
            std::fs::write(app.join("__harness.php"), HARNESS).unwrap();
            app
        })
    }

    /// `php -S` (the platform's PHP server) running the harness with exactly this environment.
    struct PhpServer {
        child: Child,
        port: u16,
    }

    impl PhpServer {
        fn start(env: &[(&str, &str)]) -> PhpServer {
            let app = app_copy();
            let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
            let child = Command::new("php")
                .args(["-S", &format!("127.0.0.1:{port}"), "-t", app.to_str().unwrap(), app.join("__harness.php").to_str().unwrap()])
                .current_dir(app)
                .env_clear()
                .env("PATH", std::env::var("PATH").unwrap_or_default())
                .envs(env.iter().map(|(k, v)| (k.to_string(), v.to_string())))
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .expect("php -S");
            for _ in 0..200 {
                if TcpStream::connect(("127.0.0.1", port)).is_ok() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            PhpServer { child, port }
        }

        fn call(&self, spec: Value, method: &str, target: &str, headers: &[(&str, &str)]) -> Value {
            let mut req = format!("{method} {target} HTTP/1.0\r\nHost: 127.0.0.1:{}\r\nX-Test-Spec: {}\r\n", self.port, spec);
            for (n, v) in headers {
                req.push_str(&format!("{n}: {v}\r\n"));
            }
            req.push_str("\r\n");
            let mut s = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
            s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
            s.write_all(req.as_bytes()).unwrap();
            let mut raw = Vec::new();
            s.read_to_end(&mut raw).unwrap();
            let text = String::from_utf8_lossy(&raw);
            let body = text.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
            serde_json::from_str(body).unwrap_or_else(|e| panic!("harness answer {e}: {text}"))
        }
    }

    impl Drop for PhpServer {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    /// One environment for both sides: the Rust process environment (under the lock) and the PHP server's.
    struct Both {
        php: PhpServer,
        _scratch: Scratch,
        sec_dir: PathBuf,
    }

    fn both(env: &[(&str, &str)]) -> Option<Both> {
        if !php_available() {
            eprintln!("php not on PATH: skipping the PHP parity check");
            return None;
        }
        let scratch = Scratch::new();
        let sec = scratch.0.join("security");
        let cache = scratch.0.join("cache");
        let mut all: Vec<(&str, &str)> = env.to_vec();
        all.push(("HASHCOD_SECURITY_DIR", sec.to_str().unwrap()));
        all.push(("HASHCOD_CACHE_DIR", cache.to_str().unwrap()));
        set_env(&all);
        Some(Both { php: PhpServer::start(&all), sec_dir: sec, _scratch: scratch })
    }

    fn php_lines(v: &Value) -> Vec<String> {
        v["headers"].as_array().unwrap().iter().map(|h| h.as_str().unwrap().to_string()).collect()
    }

    fn rust_ctx(target: &str, headers: &[(&str, &str)], remote: &str) -> Ctx {
        ctx_at(app_copy(), "GET", target, headers, remote)
    }

    #[test]
    fn parity_security_headers_and_csp() {
        let _g = lock();
        let cases: &[(Pairs, Pairs, &str)] = &[
            (&[], &[], "127.0.0.1"),
            (&[], &[("X-Forwarded-Proto", "HTTPS")], "127.0.0.1"),
            (&[("SUPABASE_URL", "https://projabc.supabase.co"), ("DESKCOMM_CRM_URL", " https://CRM.Example.com:8443/app ")], &[], "127.0.0.1"),
            (&[("SUPABASE_URL", "'https://projabc.supabase.co/'"), ("HASHCOD_SHARED_CLOUD_URL", "https://projabc.supabase.co/functions/v1/x/")], &[], "127.0.0.1"),
            (&[("HASHCOD_SHARED_CLOUD_URL", "http://insecure.example"), ("DESKCOMM_CRM_URL", "ftp://crm.example")], &[], "127.0.0.1"),
            (&[("HASHCOD_SHARED_CLOUD_URL", "https://files.example:8443/x"), ("DESKCOMM_CRM_URL", "http://crm.example:0")], &[], "127.0.0.1"),
            (&[("HASHCOD_SHARED_CLOUD_URL", "https://10.0.0.1/x"), ("SUPABASE_URL", "https://user:pw@sb.example")], &[], "127.0.0.1"),
            (&[("RAILWAY_ENVIRONMENT_ID", "abc")], &[("X-L8-Railway-Proto", " https ")], "127.0.0.1"),
            (&[("RAILWAY_ENVIRONMENT_ID", "abc")], &[("X-L8-Railway-Proto", "https")], "8.8.8.8"),
        ];
        for (env, headers, remote) in cases {
            let Some(b) = both(env) else { return };
            let php = b.php.call(json!({"action": "headers", "remote": remote}), "GET", "/", headers);
            let mut c = rust_ctx("/", headers, remote);
            assert!(matches!(apply_headers(&mut c), Step::Go(())));
            assert!(matches!(apply_headers(&mut c), Step::Go(())));
            assert_eq!(normalize(&header_lines(&c.out)), normalize(&php_lines(&php)), "env {env:?} headers {headers:?}");
            let php_nonce = php["result"].as_str().unwrap();
            assert!(php_lines(&php).iter().any(|l| l.contains(&format!("'nonce-{php_nonce}'"))));
            assert_eq!(php_nonce.len(), csp_nonce(&c).len());
        }
    }

    #[test]
    fn parity_cors() {
        let _g = lock();
        let origins = "https://app.example.com, http://localhost:3000/ ,bad origin,https://x.example/path";
        let cases: &[(Pairs, Pairs)] = &[
            (&[], &[("Origin", "https://app.example.com")]),
            (&[("L8_CORS_ORIGINS", origins)], &[("Origin", "https://app.example.com")]),
            (&[("L8_CORS_ORIGINS", origins)], &[("Origin", "https://app.example.com/")]),
            (&[("L8_CORS_ORIGINS", origins)], &[("Origin", "http://localhost:3000")]),
            (&[("L8_CORS_ORIGINS", origins)], &[("Origin", "https://evil.example")]),
            (&[("L8_CORS_ORIGINS", origins)], &[("Origin", "https://x.example/path")]),
            (&[("L8_CORS_ORIGINS", origins)], &[]),
        ];
        for (env, headers) in cases {
            let Some(b) = both(env) else { return };
            let php = b.php.call(json!({"action": "cors"}), "GET", "/", headers);
            let mut c = rust_ctx("/", headers, "127.0.0.1");
            assert!(matches!(apply_cors(&mut c), Step::Go(())));
            assert_eq!(header_lines(&c.out), php_lines(&php), "env {env:?} headers {headers:?}");
        }
    }

    #[test]
    fn parity_client_ip() {
        let _g = lock();
        let cases: &[(Pairs, Pairs, &str)] = &[
            (&[], &[], "127.0.0.1"),
            (&[], &[("CF-Connecting-IP", "203.0.113.7"), ("X-Forwarded-For", "8.8.8.8, 10.0.0.1"), ("X-Real-IP", "9.9.9.9")], "127.0.0.1"),
            (&[], &[("X-Forwarded-For", " 8.8.8.8 , 10.0.0.1"), ("X-Real-IP", "9.9.9.9")], "127.0.0.1"),
            (&[], &[("X-Forwarded-For", "not-an-ip, 1.1.1.1"), ("X-Real-IP", "9.9.9.9")], "127.0.0.1"),
            (&[], &[("X-Forwarded-For", "0"), ("CF-Connecting-IP", "0"), ("X-Real-IP", "2606:4700::1")], "127.0.0.1"),
            (&[], &[("X-Forwarded-For", ",8.8.8.8")], "127.0.0.1"),
            (&[], &[("X-Forwarded-For", "10.1.2.3")], "127.0.0.1"),
            (&[], &[("CF-Connecting-IP", "8.8.8.8")], "8.8.4.4"),
            (&[], &[("CF-Connecting-IP", "8.8.8.8")], "162.158.10.10"),
            (&[], &[("CF-Connecting-IP", "8.8.8.8")], "::1"),
            (&[("L8_TRUST_PROXY", "Off")], &[("CF-Connecting-IP", "8.8.8.8")], "127.0.0.1"),
            (&[("RAILWAY_ENVIRONMENT_ID", "env")], &[("X-L8-Railway-Real-IP", "8.8.8.8"), ("CF-Connecting-IP", "1.1.1.1")], "127.0.0.1"),
            (&[("RAILWAY_ENVIRONMENT_ID", "env")], &[("CF-Connecting-IP", "1.1.1.1")], "127.0.0.1"),
            (&[("RAILWAY_ENVIRONMENT_ID", "env")], &[("X-L8-Railway-Real-IP", "8.8.8.8"), ("CF-Connecting-IP", "1.1.1.1")], "10.0.0.5"),
            (&[], &[("X-Forwarded-For", "1.1.1.1"), ("X_Forwarded_For", "2.2.2.2")], "127.0.0.1"),
        ];
        for (env, headers, remote) in cases {
            let Some(b) = both(env) else { return };
            let php = b.php.call(json!({"action": "clientip", "remote": remote}), "GET", "/", headers);
            let c = rust_ctx("/", headers, remote);
            let Step::Go(ip) = client_ip(&c) else { panic!("client ip step") };
            assert_eq!(json!(ip), php["result"], "env {env:?} headers {headers:?} remote {remote}");
        }
    }

    #[test]
    fn parity_ip_rules_and_paths() {
        let _g = lock();
        let Some(b) = both(&[]) else { return };
        let ips = [
            "1.2.3.4", "8.8.8.8", "10.0.0.1", "127.0.0.1", "169.254.1.1", "100.64.1.1", "192.0.2.5", "198.51.100.1", "203.0.113.7", "240.0.0.9",
            "0.0.0.0", "172.20.1.1", "104.17.1.1", "131.0.73.1", "::1", "::", "fe80::9", "fd12::1", "2606:4700:1::5", "2a06:98c7::1", "2001:db8::5",
            "::ffff:127.0.0.1", "localhost", "", " 8.8.8.8 ", "1.2.3", "5f::1",
        ];
        let php = b.php.call(json!({"action": "filter", "ips": ips.to_vec()}), "GET", "/", &[]);
        for (i, ip) in ips.iter().enumerate() {
            let got = json!([php_valid_ip(ip, false), php_valid_ip(ip, true), is_trusted_proxy(ip), threat_is_private_ip(ip), gate_is_private_ip(ip)]);
            assert_eq!(got, php["result"][i], "{ip:?}");
        }
        let paths = [
            "/", "/composer.json", "/COMPOSER.JSON", "/.git", "/.git/config", "/.gitx", "/data_storage", "/data_storage/x", "/a.php", "/A.PHP",
            "/x/y.yml", "/jupyter/files/plantilla.yaml", "/jupyter/files/x.php", "/a/../b", "/a\\b", "/foo.env", "/x.log\n", "/x.png", "/x.PNG",
            "/uploads/x.png", "/components/markdown/pglite.data", "/wp-admin", "/wp-admin/x", "/wp-adminx", "/admin", "/api/admin/debug",
            "/api/honeypot/zzz", "/.env", "/.aws/credentials", "/Actuator/Health", "/favicon.ico", "/old/stuff", "/.DS_Store", "/.ds_store",
            "sqlmap/1.0", "Mozilla nuclei", "burp suite", "Burp x", "",
        ];
        let php = b.php.call(json!({"action": "paths", "paths": paths.to_vec()}), "GET", "/", &[]);
        for (i, p) in paths.iter().enumerate() {
            let got = json!([is_denied_path(p), is_allowed_static(p), is_probe_path(p), is_honeypot(p), is_scanner_ua(p)]);
            assert_eq!(got, php["result"][i], "{p:?}");
        }
    }

    #[test]
    fn parity_bans() {
        let _g = lock();
        let Some(b) = both(&[]) else { return };
        // PHP bans, Rust sees it (and the reverse), with byte-identical files.
        let php = b.php.call(json!({"action": "ban", "ip": "8.8.8.8", "seconds": 30, "reason": "auth_fail/x"}), "GET", "/", &[]);
        let c = rust_ctx("/", &[], "127.0.0.1");
        assert!(matches!(ip_is_banned(&c, "8.8.8.8"), Step::Go(true)));
        let php_file = php["result"].as_str().unwrap().to_string();
        let t = php["time"].as_i64().unwrap();
        TEST_NOW.with(|n| n.set(Some(t)));
        assert!(matches!(ip_ban(&c, 30, "auth_fail/x", Some("8.8.8.8")), Step::Go(())));
        TEST_NOW.with(|n| n.set(None));
        let rust_file = std::fs::read_to_string(ban_path(&c, "8.8.8.8")).unwrap();
        if php_file.contains(&format!("\"until\":{}", t + 60)) {
            assert_eq!(rust_file, php_file);
        }
        assert!(matches!(ip_ban(&c, 900, "scanner", Some("2606:4700::7")), Step::Go(())));
        let php = b.php.call(json!({"action": "banned", "ip": "2606:4700::7"}), "GET", "/", &[]);
        assert_eq!(php["result"], json!(true));
        // Expired, malformed and list-shaped files: not banned on either side; the expired file is removed.
        for (ip, content) in [("1.1.1.1", r#"{"until":1000,"reason":"x"}"#), ("1.1.1.2", "not json"), ("1.1.1.3", "[1,2]"), ("1.1.1.4", r#"{"until":"99999999999"}"#)] {
            std::fs::write(b.sec_dir.join(format!("ban_{}.json", &sha256_hex(ip)[..24])), content).unwrap();
            let Step::Go(rust) = ip_is_banned(&c, ip) else { panic!() };
            std::fs::write(b.sec_dir.join(format!("ban_{}.json", &sha256_hex(ip)[..24])), content).unwrap();
            let php = b.php.call(json!({"action": "banned", "ip": ip}), "GET", "/", &[]);
            assert_eq!(json!(rust), php["result"], "{ip} {content}");
        }
        assert!(!b.sec_dir.join(format!("ban_{}.json", &sha256_hex("1.1.1.1")[..24])).exists());
    }

    #[test]
    fn parity_rate_limit_burst() {
        let _g = lock();
        for (limit, window, n, ip) in [(5u32, 3600u64, 14usize, Some("8.8.8.8")), (3, 86400, 10, None), (40, 7200, 45, Some("2606:4700::1"))] {
            let Some(_b) = both(&[]) else { return };
            let bucket = format!("parity_{}", SEQ.fetch_add(1, Ordering::SeqCst));
            let headers = [("X-Forwarded-For", "9.9.9.9")];
            let mut spec = json!({"action": "rate", "bucket": bucket, "limit": limit, "window": window, "n": n});
            if let Some(ip) = ip {
                spec["ip"] = json!(ip);
            }
            let php = loop {
                let php = _b.php.call(spec.clone(), "GET", "/", &headers);
                if php["result"]["start"] == php["result"]["end"] {
                    break php; // the burst stayed within one second, so both sides use one clock value
                }
            };
            let t = php["result"]["start"].as_i64().unwrap();
            let c = rust_ctx("/", &headers, "127.0.0.1");
            for i in 0..n {
                let Step::Go(r) = rate_allow_sliding_at(&c, &bucket, limit as i64, window as i64, ip, t) else { panic!() };
                let e = &php["result"]["results"][i];
                let expected = (e["allowed"].as_bool(), e["count"].as_f64(), e["remaining"].as_i64(), e["retry_after"].as_i64(), e["challenge_required"].as_bool());
                let got = (Some(r.allowed), Some(r.count), Some(r.remaining), Some(r.retry_after), Some(r.challenge_required));
                assert_eq!(got, expected, "request {i} of {bucket}");
            }
            let shard = std::fs::read_to_string(shard_path(&c, &format!("rl_{bucket}"), ip.unwrap_or("9.9.9.9"))).unwrap();
            assert_eq!(json!(shard), php["result"]["shard"]);
        }
    }

    #[test]
    fn parity_error_responders() {
        let _g = lock();
        let Some(b) = both(&[("CF_TURNSTILE_SITE_KEY", " '0x4AAAA/site' ")]) else { return };
        let c = rust_ctx("/", &[], "127.0.0.1");
        let mut cases: Vec<(Value, Reply)> = vec![
            (json!({"action": "challenge", "retry": 17, "bucket": "api_ip_burst"}), match rate_challenge(&c, 17, "api_ip_burst") { Step::Go(r) => r, _ => panic!() }),
            (json!({"action": "responders", "which": "banned"}), ip_banned_json(&c)),
            (json!({"action": "responders", "which": "notfound"}), not_found_json(&c)),
            (json!({"action": "responders", "which": "unauth"}), unauthorized_json(&c, "Se requiere sesión")),
            (json!({"action": "responders", "which": "forbidden"}), forbidden_json(&c, "No/pasa")),
            (json!({"action": "responders", "which": "bad"}), bad_request_json(&c, "Mal", "bad_x")),
        ];
        cases.push((json!({"action": "responders", "which": "quiet"}), match not_found_quiet(&c) { Step::Go(r) => r, _ => panic!() }));
        cases.push((json!({"action": "responders", "which": "deny"}), match rate_deny_json(&c, 42) { Step::Go(r) => r, _ => panic!() }));
        for (spec, rust) in cases {
            let php = b.php.call(spec.clone(), "GET", "/", &[]);
            assert_eq!(json!(rust.status), php["status"], "{spec}");
            assert_eq!(header_lines(&rust), php_lines(&php), "{spec}");
            assert_eq!(json!(String::from_utf8(rust.body).unwrap()), php["body"], "{spec}");
        }
    }

    /// Writes the reputation cache file PHP's threat-intel.php reads, for a public IP.
    fn seed_threat(ip: &str, status: &str, score: i64, source: &str) {
        let hash = sha256_hex(&format!("threat_ip_{ip}"));
        let dir = app_copy().join("data_storage/security/threat_cache").join(&hash[0..2]).join(&hash[2..4]);
        std::fs::create_dir_all(&dir).unwrap();
        let t = now();
        let v = json!({"status": status, "score": score, "source": source, "cached": false, "ip": ip, "details": {}, "cached_at": t, "expires_at": t + 3600});
        std::fs::write(dir.join(format!("ip_{}.json", &hash[4..32])), php_json(&v, JSON_DEFAULT)).unwrap();
    }

    /// A fresh public IP per call, so tests never share counters, bans or reputation entries.
    fn fresh_ip() -> String {
        let n = SEQ.fetch_add(1, Ordering::SeqCst) + (std::process::id() as usize % 200) * 1000;
        format!("8.{}.{}.{}", 10 + (n / 65536) % 200, (n / 256) % 256, n % 256)
    }

    enum Outcome {
        Php,
        Answer(Value),
    }

    /// Runs `securityBootstrap($mode)` in PHP and `bootstrap` in Rust at the second PHP saw, in the same shape.
    fn boot(b: &Both, mode: &str, method: &str, target: &str, headers: &[(&str, &str)]) -> (Value, Outcome) {
        let php = b.php.call(json!({"action": "bootstrap", "mode": mode}), method, target, headers);
        let mut c = ctx_at(app_copy(), method, target, headers, "127.0.0.1");
        TEST_NOW.with(|n| n.set(php["time"].as_i64()));
        let step = bootstrap(&mut c, mode);
        TEST_NOW.with(|n| n.set(None));
        let rust = match step {
            Step::Php => Outcome::Php,
            Step::Go(()) => Outcome::Answer(json!({"status": 200, "headers": normalize(&header_lines(&c.out)), "body": "PASSED", "exited": false})),
            Step::Halt(r) => Outcome::Answer(json!({"status": r.status, "headers": normalize(&header_lines(&r)), "body": String::from_utf8(r.body).unwrap(), "exited": true})),
        };
        let php_shape = json!({"status": php["status"], "headers": normalize(&php_lines(&php)), "body": php["body"], "exited": php["exited"], "time": php["time"], "time_end": php["time_end"]});
        (php_shape, rust)
    }

    fn assert_same(b: &Both, mode: &str, method: &str, target: &str, headers: &[(&str, &str)]) -> Value {
        let (php, rust) = boot(b, mode, method, target, headers);
        match rust {
            // A request PHP served across a second boundary may have read either second: only its status must agree.
            Outcome::Answer(r) if php["time"] != php["time_end"] => assert_eq!(r["status"], php["status"], "{mode} {target}"),
            Outcome::Answer(r) => {
                let mut php_cmp = php.clone();
                php_cmp.as_object_mut().unwrap().retain(|k, _| !k.starts_with("time"));
                assert_eq!(r, php_cmp, "{mode} {method} {target} {headers:?}")
            }
            Outcome::Php => panic!("Rust handed {mode} {target} {headers:?} to PHP; PHP answered {php}"),
        }
        php
    }

    /// Rust must hand this request to PHP (checked before PHP runs, since PHP may then cache what it learned).
    fn assert_php(_b: &Both, mode: &str, target: &str, headers: &[(&str, &str)]) {
        let mut c = ctx_at(app_copy(), "GET", target, headers, "127.0.0.1");
        assert!(matches!(bootstrap(&mut c, mode), Step::Php), "{mode} {target} {headers:?} should go to PHP");
    }

    #[test]
    fn parity_bootstrap_outcomes() {
        let _g = lock();
        let Some(b) = both(&[("CF_TURNSTILE_SITE_KEY", "0x4site")]) else { return };
        // Loopback visitor: every path rule, both modes.
        for (mode, target) in [
            ("api", "/api/things?x=1"), ("web", "/"), ("web", "/l8/app.js"), ("api", "/composer.json"), ("web", "/composer.json"),
            ("api", "/admin"), ("web", "/wp-admin/x"), ("api", "/api/admin-device/status"), ("api", "/api/cloudflare/turnstile/verify"),
            ("api", "/api/hashcod-craft"), ("api", "/api/admin/consigna"), ("api", "/x/../y"), ("web", "/backup.sql"),
        ] {
            assert_same(&b, mode, "GET", target, &[]);
        }
        assert_same(&b, "api", "GET", "/api/forms-library/a.pdf", &[]);
        assert_same(&b, "api", "POST", "/api/forms-library/a.pdf", &[]); // (a HEAD answer has no body for the harness to read)
        let bearer = format!("Bearer hck_{}", "c".repeat(48));
        assert_same(&b, "api", "POST", "/api/constancia/public/verify-batch", &[("Authorization", &bearer)]);
        assert_same(&b, "api", "GET", "/api/x", &[("Origin", "https://a.example"), ("X-Forwarded-Proto", "https")]);

        // Public visitors through the proxy, answered from the reputation cache.
        let allow = fresh_ip();
        seed_threat(&allow, "ALLOW", 5, "stopforumspam");
        assert_same(&b, "api", "GET", "/api/x", &[("X-Forwarded-For", &allow)]);
        assert_same(&b, "web", "GET", "/", &[("X-Forwarded-For", &allow), ("User-Agent", "Mozilla/5.0")]);
        let blocked = fresh_ip();
        seed_threat(&blocked, "BLOCK", 92, "abuseipdb/v2");
        assert_same(&b, "api", "GET", "/api/x", &[("X-Forwarded-For", &blocked)]);
        assert_same(&b, "web", "GET", "/", &[("X-Forwarded-For", &blocked)]);
        let unknown = fresh_ip();
        assert_php(&b, "api", "/api/x", &[("X-Forwarded-For", &unknown)]); // PHP would ask the providers

        // Bans: api answers 403 JSON, web a quiet 404.
        let banned = fresh_ip();
        seed_threat(&banned, "ALLOW", 0, "x");
        let c = rust_ctx("/", &[], "127.0.0.1");
        assert!(matches!(ip_ban(&c, 600, "test", Some(&banned)), Step::Go(())));
        assert_same(&b, "api", "GET", "/api/x", &[("X-Forwarded-For", &banned)]);
        assert_same(&b, "web", "GET", "/page", &[("X-Forwarded-For", &banned)]);

        // A scanner on a probe path (web) and on the API.
        let scanner = fresh_ip();
        seed_threat(&scanner, "ALLOW", 0, "x");
        assert_same(&b, "web", "GET", "/wordpress", &[("X-Forwarded-For", &scanner), ("User-Agent", "sqlmap/1.7")]);
        assert_same(&b, "api", "GET", "/api/x", &[("X-Forwarded-For", &scanner), ("User-Agent", "sqlmap/1.7")]);

        // What stays in PHP.
        assert_php(&b, "api", "/api/honeypot/debug", &[]);
        assert_php(&b, "web", "/.env", &[]);
        assert_php(&b, "api", "/api/x", &[("X-CF-Clearance-Token", &format!("e30.{}", "1".repeat(64)))]);
        assert_php(&b, "web", "//evil.example/x", &[]);
    }

    #[test]
    fn parity_bootstrap_gate_modes() {
        let _g = lock();
        let ip = fresh_ip();
        seed_threat(&ip, "ALLOW", 0, "x");
        for mode in ["enforce", "observe", "off", "junk"] {
            let Some(b) = both(&[("L8_ABUSE_GATE", mode)]) else { return };
            if mode == "enforce" {
                assert_php(&b, "api", "/api/x", &[("X-Forwarded-For", &ip)]);
            } else {
                assert_same(&b, "api", "GET", "/api/x", &[("X-Forwarded-For", &ip)]);
            }
            assert_same(&b, "api", "GET", "/api/x", &[]); // loopback is never judged
        }
    }

    #[test]
    fn parity_bootstrap_api_burst_and_challenges() {
        let _g = lock();
        let Some(b) = both(&[("CF_TURNSTILE_SITE_KEY", "0x4burst")]) else { return };
        // 40 requests per 10 s per IP, then the Turnstile challenge (rate <= 100), then plain 429s.
        let ip = fresh_ip();
        seed_threat(&ip, "ALLOW", 1, "x");
        let mut statuses = Vec::new();
        for _ in 0..43 {
            let php = assert_same(&b, "api", "GET", "/api/burst", &[("X-Forwarded-For", &ip)]);
            statuses.push(php["status"].as_i64().unwrap());
        }
        assert!(statuses.contains(&429), "the burst reached the limit: {statuses:?}");
        // A CHALLENGE reputation: 10 per minute, then the threat_reputation challenge.
        let risky = fresh_ip();
        seed_threat(&risky, "CHALLENGE", 55, "ipqualityscore");
        let mut last = Value::Null;
        for _ in 0..12 {
            last = assert_same(&b, "web", "GET", "/page", &[("X-Forwarded-For", &risky)]);
        }
        assert_eq!(last["status"], json!(429));
        // The admin device route is exempt from the reputation challenge.
        assert_same(&b, "api", "GET", "/api/admin-device/verify", &[("X-Forwarded-For", &risky)]);
    }

    #[test]
    fn parity_bootstrap_scanner_ban() {
        let _g = lock();
        for mode in ["api", "web"] {
            let Some(b) = both(&[]) else { return };
            // Each side keeps its own ban files here, so PHP's ban cannot leak into Rust's replay of the same request.
            let rust_dir = b._scratch.0.join("rust-security");
            std::env::set_var("HASHCOD_SECURITY_DIR", &rust_dir);
            let ip = fresh_ip();
            seed_threat(&ip, "ALLOW", 0, "x");
            let mut last = Value::Null;
            for _ in 0..16 {
                last = assert_same(&b, mode, "GET", "/api/scan", &[("X-Forwarded-For", &ip), ("User-Agent", "Nikto/2.5")]);
            }
            assert_eq!(last["status"], json!(if mode == "api" { 429 } else { 404 }));
            let name = format!("ban_{}.json", &sha256_hex(&ip)[..24]);
            let php_ban: Value = serde_json::from_slice(&std::fs::read(b.sec_dir.join(&name)).unwrap()).unwrap();
            let rust_ban: Value = serde_json::from_slice(&std::fs::read(rust_dir.join(&name)).unwrap()).unwrap();
            assert_eq!((php_ban["reason"].clone(), rust_ban["reason"].clone()), (json!("scanner"), json!("scanner")));
            assert!((php_ban["until"].as_i64().unwrap() - rust_ban["until"].as_i64().unwrap()).abs() <= 1);
            // Banned now: the next request is refused the same way on both sides.
            std::fs::copy(b.sec_dir.join(&name), rust_dir.join(&name)).unwrap();
            assert_same(&b, mode, "GET", "/api/scan", &[("X-Forwarded-For", &ip), ("User-Agent", "Nikto/2.5")]);
        }
    }
}
