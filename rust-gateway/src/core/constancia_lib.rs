//! The pure parts of constancia-lib.php and constancia-store.php the public constancia pages need: configuration
//! (`constanciaEnv`, `constanciaDataDir`, `constanciaDomain`), JCS (RFC 8785, as `constanciaJcs` writes it), base58btc,
//! Multikey, the issuer key (`constanciaIssuerKeypair`, `constanciaKeyId`) and the DID document (`constanciaDidDocument`),
//! plus `htmlspecialchars` and `json_encode(…, JSON_PRETTY_PRINT)`.
//!
//! Everything that would write a file, generate a key or ask the Supabase mirror is reported as `Step::Php`, before
//! anything is done, so PHP does it.

use std::path::PathBuf;

use serde_json::{json, Map, Value};

use super::phpjson;
use super::env::Env;
use super::{Ctx, Step};
use crate::step;

pub const BASE58: &[u8] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
pub const DEFAULT_DOMAIN: &str = "hashcodcodespace.dev";

/// `constanciaEnv($name, $default)`: the secret (trimmed) when set, else the process environment (trimmed), else the default.
pub fn env(env: &Env, name: &str, default: &str) -> Step<String> {
    match env.secret(name) {
        Ok(v) if !v.is_empty() => return Step::Go(phpjson::trim(&v).to_string()),
        Ok(_) => {}
        Err(_) => return Step::Php,
    }
    match std::env::var(name) {
        Ok(v) if !v.is_empty() => Step::Go(phpjson::trim(&v).to_string()),
        _ => Step::Go(default.to_string()),
    }
}

/// `constanciaDataDir()`; `Php` when the directory is missing (PHP would create it).
pub fn data_dir(e: &Env) -> Step<PathBuf> {
    let configured = step!(env(e, "HASHCOD_SEAL_DATA_DIR", ""));
    let dir = if configured.is_empty() { e.app_dir.join("data_storage/constancia") } else { PathBuf::from(configured) };
    if dir.is_dir() { Step::Go(dir) } else { Step::Php }
}

fn domain_like(s: &str) -> bool {
    phpjson::dollar_match(s, |s| (3..=120).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-'))
}

/// `constanciaPublicHost()`'s host test: `/^(?=.{4,120}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/` and not an IPv4 address.
fn public_host_like(host: &str) -> bool {
    let core = |h: &str| -> bool {
        if !(4..=120).contains(&h.len()) {
            return false;
        }
        let labels: Vec<&str> = h.split('.').collect();
        if labels.len() < 2 {
            return false;
        }
        let (tld, rest) = labels.split_last().unwrap();
        tld.len() >= 2
            && tld.bytes().all(|b| b.is_ascii_lowercase())
            && rest.iter().all(|l| {
                let b = l.as_bytes();
                !b.is_empty()
                    && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
                    && b[0] != b'-'
                    && b[b.len() - 1] != b'-'
            })
    };
    // The lookahead `(?=.{4,120}$)` and the final `$` may each sit before a trailing newline; such a host is never
    // pinned by Rust (it is treated as a host PHP might pin, so the request goes to PHP).
    core(host) || host.strip_suffix('\n').is_some_and(core)
}

/// `constanciaDomain()`. A host that PHP would pin into `domain.txt` (a public HTTPS host with no domain configured or
/// pinned yet) is left to PHP.
pub fn domain(ctx: &Ctx) -> Step<String> {
    let configured = step!(env(&ctx.env, "HASHCOD_SEAL_DOMAIN", "")).to_ascii_lowercase();
    if domain_like(&configured) {
        return Step::Go(configured);
    }
    let pin = step!(data_dir(&ctx.env)).join("domain.txt");
    if let Ok(raw) = std::fs::read(&pin) {
        let pinned = phpjson::trim(&String::from_utf8_lossy(&raw)).to_ascii_lowercase();
        if domain_like(&pinned) {
            return Step::Go(pinned);
        }
    }
    let host = super::router_steps::server_var(ctx, "HTTP_HOST").unwrap_or_default();
    let host = phpjson::trim(&host).to_ascii_lowercase();
    // mldsaHttps() is securityIsHttps() once security.php is loaded, else HTTPS / X-Forwarded-Proto: with either true
    // PHP pins the host. Both are false only when neither the forwarded nor the Railway protocol header says https.
    let maybe_https = super::auth::is_https(ctx)
        || super::router_steps::server_var(ctx, "HTTP_X_FORWARDED_PROTO").is_some_and(|v| v.eq_ignore_ascii_case("https"));
    if maybe_https && public_host_like(&host) && !is_ipv4_like(&host) {
        return Step::Php;
    }
    Step::Go(DEFAULT_DOMAIN.to_string())
}

/// `preg_match('/^\d+(\.\d+){3}$/', $host)`.
fn is_ipv4_like(h: &str) -> bool {
    let h = h.strip_suffix('\n').unwrap_or(h);
    let parts: Vec<&str> = h.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

/* ------------------------------------------------------------------ JCS ------------------------------------------------------------------ */

/// Why a value cannot be canonicalized the way PHP does (PHP throws: floats and other types are unsupported).
#[derive(Debug)]
pub struct Unsupported;

/// `constanciaJcs($value)` over a value as `json_decode($raw, true)` returns it (see `phpjson::decode`).
pub fn jcs(value: &Value) -> Result<String, Unsupported> {
    let mut out = String::new();
    jcs_into(value, &mut out)?;
    Ok(out)
}

fn jcs_into(value: &Value, out: &mut String) -> Result<(), Unsupported> {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => match n.as_i64() {
            Some(i) => out.push_str(&i.to_string()),
            None => return Err(Unsupported),
        },
        Value::String(s) => jcs_string(s, out),
        Value::Array(items) => jcs_list(items.iter(), out)?,
        Value::Object(map) => {
            if map.keys().enumerate().all(|(i, k)| *k == i.to_string()) {
                return jcs_list(map.values(), out);
            }
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            out.push('{');
            for (i, k) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                jcs_string(k, out);
                out.push(':');
                jcs_into(&map[k.as_str()], out)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

fn jcs_list<'a>(items: impl Iterator<Item = &'a Value>, out: &mut String) -> Result<(), Unsupported> {
    out.push('[');
    for (i, item) in items.enumerate() {
        if i > 0 {
            out.push(',');
        }
        jcs_into(item, out)?;
    }
    out.push(']');
    Ok(())
}

/// `json_encode($s, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_LINE_TERMINATORS)`.
fn jcs_string(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

/* ------------------------------------------------------------------ base58 / Multikey ------------------------------------------------------------------ */

/// `constanciaBase58Encode($bytes)`.
pub fn base58_encode(bytes: &[u8]) -> String {
    let zeros = bytes.iter().take_while(|b| **b == 0).count();
    let mut num: Vec<u32> = bytes.iter().map(|b| *b as u32).collect();
    let mut out = Vec::new();
    while !num.is_empty() {
        let mut rem = 0u32;
        let mut next = Vec::new();
        for d in &num {
            let acc = rem * 256 + d;
            let q = acc / 58;
            rem = acc % 58;
            if !next.is_empty() || q != 0 {
                next.push(q);
            }
        }
        out.push(BASE58[rem as usize]);
        num = next;
    }
    out.reverse();
    let mut s = "1".repeat(zeros);
    s.push_str(std::str::from_utf8(&out).unwrap());
    s
}

/// `constanciaBase58Decode($text)`; `None` on a character outside the alphabet.
pub fn base58_decode(text: &[u8]) -> Option<Vec<u8>> {
    let zeros = text.iter().take_while(|b| **b == b'1').count();
    let mut num: Vec<u32> = Vec::new();
    for c in text {
        let val = BASE58.iter().position(|a| a == c)? as u32;
        let mut carry = val;
        for j in (0..num.len()).rev() {
            carry += num[j] * 58;
            num[j] = carry & 0xff;
            carry >>= 8;
        }
        while carry != 0 {
            num.insert(0, carry & 0xff);
            carry >>= 8;
        }
    }
    let mut out = vec![0u8; zeros];
    out.extend(num.iter().map(|b| *b as u8));
    Some(out)
}

/// `constanciaMultikey($publicKey)`.
pub fn multikey(public_key: &[u8]) -> String {
    let mut raw = vec![0xed, 0x01];
    raw.extend_from_slice(public_key);
    format!("z{}", base58_encode(&raw))
}

/// `constanciaPublicKeyFromMultikey($multibase)`.
pub fn public_key_from_multikey(multibase: &[u8]) -> Option<Vec<u8>> {
    if multibase.first() != Some(&b'z') {
        return None;
    }
    let raw = base58_decode(&multibase[1..])?;
    (raw.len() == 34 && raw.starts_with(&[0xed, 0x01])).then(|| raw[2..].to_vec())
}

/* ------------------------------------------------------------------ issuer key / DID ------------------------------------------------------------------ */

/// The Ed25519 public key of a 32-byte seed (`sodium_crypto_sign_publickey(sodium_crypto_sign_seed_keypair($seed))`).
pub fn ed25519_public(seed: &[u8]) -> Option<Vec<u8>> {
    let pair = ring::signature::Ed25519KeyPair::from_seed_unchecked(seed).ok()?;
    Some(ring::signature::KeyPair::public_key(&pair).as_ref().to_vec())
}

fn key_id_like(s: &str) -> bool {
    phpjson::dollar_match(s, |s| (3..=60).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-'))
}

/// The issuer's public key and whether it comes from the configured seed (`constanciaEnvSeedConfigured()`).
/// `None`: no key (PHP: `constanciaAutoKeypair()` null). `Php` where PHP would generate a key or ask the mirror.
pub fn issuer_public_key(e: &Env) -> Step<Option<(Vec<u8>, bool)>> {
    let seed_b64 = step!(env(e, "HASHCOD_SEAL_ED25519_SEED_B64", ""));
    if let Some(seed) = super::env::php_base64_decode_strict(seed_b64.as_bytes()).filter(|s| s.len() == 32) {
        return Step::Go(ed25519_public(&seed).map(|p| (p, true)));
    }
    // constanciaAutoKeypair(): a valid issuer.seed is used as is; anything else creates (and mirrors) a key: PHP.
    let file = step!(data_dir(e)).join("issuer.seed");
    let Ok(raw) = std::fs::read(&file) else { return Step::Php };
    let Some(seed) = super::env::php_base64_decode_strict(super::env::php_trim_bytes(&raw)).filter(|s| s.len() == 32) else { return Step::Php };
    Step::Go(ed25519_public(&seed).map(|p| (p, false)))
}

/// `constanciaKeyId()` given the issuer key.
fn key_id(e: &Env, issuer: &Option<(Vec<u8>, bool)>) -> Step<String> {
    if let Some((public, false)) = issuer {
        return Step::Go(format!("auto-{}", &super::gates::sha256_hex(public)[..10]));
    }
    let k = step!(env(e, "HASHCOD_SEAL_KEY_ID", "key-2026-01"));
    Step::Go(if key_id_like(&k) { k } else { "key-2026-01".to_string() })
}

/// `constanciaPublicKeys()`: keys.json, filtered. `Php` when the file is missing or unreadable and the mirror is
/// configured (PHP would download it and write keys.json).
fn public_keys(e: &Env) -> Step<Vec<Value>> {
    let path = step!(data_dir(e)).join("keys.json");
    let rows = match std::fs::read(&path) {
        Ok(raw) => match phpjson::decode(&raw) {
            Ok(v) => v.filter(phpjson::is_array),
            Err(_) => return Step::Php,
        },
        Err(_) => None,
    };
    let rows = match rows {
        Some(r) => r,
        None => {
            if step!(super::supabase_cfg::configured(e)) {
                return Step::Php;
            }
            return Step::Go(Vec::new());
        }
    };
    let mut out = Vec::new();
    for r in phpjson::values(&rows) {
        if !matches!(r, Value::Object(_) | Value::Array(_)) {
            if r.is_string() {
                return Step::Php; // a string offset read: not reproduced
            }
            continue;
        }
        let id = step!(row_str(r, "id"));
        let mb = step!(row_str(r, "publicKeyMultibase"));
        if key_id_like(&id) && public_key_from_multikey(mb.as_bytes()).is_some() {
            out.push(r.clone());
        }
    }
    Step::Go(out)
}

/// `(string)($row[$key] ?? '')`; `Php` for a float (PHP's float-to-string is not reproduced here).
fn row_str(row: &Value, key: &str) -> Step<String> {
    match phpjson::get(row, key) {
        None | Some(Value::Null) => Step::Go(String::new()),
        Some(Value::String(s)) => Step::Go(s.clone()),
        Some(Value::Bool(b)) => Step::Go(if *b { "1".into() } else { String::new() }),
        Some(Value::Number(n)) => match n.as_i64() {
            Some(i) => Step::Go(i.to_string()),
            None => Step::Php,
        },
        Some(Value::Array(_) | Value::Object(_)) => Step::Go("Array".into()),
    }
}

/// `constanciaDidDocument()`.
pub fn did_document(e: &Env, domain: &str) -> Step<Value> {
    let did = format!("did:web:{domain}");
    let mut methods: Vec<(String, Value)> = Vec::new();
    let mut active: Vec<String> = Vec::new();
    let issuer = step!(issuer_public_key(e));
    if let Some((public, _)) = &issuer {
        let id = format!("{did}#{}", step!(key_id(e, &issuer)));
        methods.push((id.clone(), json!({"id": id, "type": "Multikey", "controller": did, "publicKeyMultibase": multikey(public)})));
        active.push(id);
    }
    let history_path = e.app_dir.join("config/seal-did-keys.json");
    let history = match std::fs::read(&history_path) {
        Ok(raw) => match phpjson::decode(&raw) {
            Ok(v) => v.filter(phpjson::is_array),
            Err(_) => return Step::Php,
        },
        Err(_) => None,
    };
    let mut rows: Vec<Value> = history.as_ref().map(|h| phpjson::values(h).into_iter().cloned().collect()).unwrap_or_default();
    // array_merge(history, keys): history's values first (keys.json's rows have integer keys, so none replaces a history
    // row), then the generated keys.
    rows.extend(step!(public_keys(e)));
    for row in &rows {
        if !matches!(row, Value::Object(_) | Value::Array(_)) {
            if row.is_string() {
                return Step::Php;
            }
            continue;
        }
        let kid = step!(row_str(row, "id"));
        let mb = step!(row_str(row, "publicKeyMultibase"));
        if !key_id_like(&kid) || public_key_from_multikey(mb.as_bytes()).is_none() {
            continue;
        }
        let id = format!("{did}#{kid}");
        if !methods.iter().any(|(k, _)| *k == id) {
            methods.push((id.clone(), json!({"id": id, "type": "Multikey", "controller": did, "publicKeyMultibase": mb})));
        }
        if !phpjson::empty(phpjson::get(row, "active")) && !active.contains(&id) {
            active.push(id);
        }
    }
    let mut doc = Map::new();
    doc.insert("@context".into(), json!(["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"]));
    doc.insert("id".into(), Value::String(did));
    doc.insert("verificationMethod".into(), Value::Array(methods.into_iter().map(|(_, v)| v).collect()));
    doc.insert("assertionMethod".into(), Value::Array(active.into_iter().map(Value::String).collect()));
    Step::Go(Value::Object(doc))
}

/* ------------------------------------------------------------------ output helpers ------------------------------------------------------------------ */

/// `htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')` for valid UTF-8 text (also what `ENT_XML1` gives).
pub fn h(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#039;"),
            c => out.push(c),
        }
    }
    out
}

/// `json_encode($value, $flags | JSON_PRETTY_PRINT)`: four spaces, `": "`, empty arrays as `[]` and `{}`.
pub fn json_pretty(value: &Value, flags: phpjson::Flags) -> Vec<u8> {
    let mut out = Vec::new();
    pretty_into(value, flags, 0, &mut out);
    out
}

fn pretty_into(value: &Value, flags: phpjson::Flags, depth: usize, out: &mut Vec<u8>) {
    let pad = |out: &mut Vec<u8>, d: usize| out.extend(std::iter::repeat_n(b' ', 4 * d));
    let list = |items: Vec<&Value>, out: &mut Vec<u8>| {
        if items.is_empty() {
            out.extend_from_slice(b"[]");
            return;
        }
        out.extend_from_slice(b"[\n");
        for (i, item) in items.iter().enumerate() {
            if i > 0 {
                out.extend_from_slice(b",\n");
            }
            pad(out, depth + 1);
            pretty_into(item, flags, depth + 1, out);
        }
        out.push(b'\n');
        pad(out, depth);
        out.push(b']');
    };
    match value {
        Value::Array(items) => list(items.iter().collect(), out),
        Value::Object(map) if map.is_empty() || map.keys().enumerate().all(|(i, k)| *k == i.to_string()) => list(map.values().collect(), out),
        Value::Object(map) => {
            out.extend_from_slice(b"{\n");
            for (i, (k, v)) in map.iter().enumerate() {
                if i > 0 {
                    out.extend_from_slice(b",\n");
                }
                pad(out, depth + 1);
                out.extend(phpjson::encode(&Value::String(k.clone()), flags));
                out.extend_from_slice(b": ");
                pretty_into(v, flags, depth + 1, out);
            }
            out.push(b'\n');
            pad(out, depth);
            out.push(b'}');
        }
        scalar => out.extend(phpjson::encode(scalar, flags)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base58_round_trip() {
        for bytes in [&b""[..], b"\0\0abc", b"\xff\xfe\x00\x01", b"hello world"] {
            assert_eq!(base58_decode(base58_encode(bytes).as_bytes()).unwrap(), bytes);
        }
        assert_eq!(base58_encode(b"hello world"), "StV1DL6CwTryKyV");
        assert!(base58_decode(b"0OIl").is_none());
    }

    #[test]
    fn jcs_rules() {
        let v: Value = serde_json::from_str(r#"{"b":[1,true,null],"a":"x/\u2028\u0001é","€":{},"0":{"0":1,"1":2},"aa":{"1":1}}"#).unwrap();
        assert_eq!(jcs(&v).unwrap(), "{\"0\":[1,2],\"a\":\"x/\u{2028}\\u0001é\",\"aa\":{\"1\":1},\"b\":[1,true,null],\"€\":[]}");
        assert!(jcs(&serde_json::json!({"a": 1.5})).is_err());
    }

    #[test]
    fn pretty_like_php() {
        let v = serde_json::json!({"a": [], "b": {"c": "d/é"}, "e": [1, "x"]});
        let s = String::from_utf8(json_pretty(&v, phpjson::SLASHES)).unwrap();
        assert_eq!(s, "{\n    \"a\": [],\n    \"b\": {\n        \"c\": \"d/\\u00e9\"\n    },\n    \"e\": [\n        1,\n        \"x\"\n    ]\n}");
    }

    #[test]
    fn hosts() {
        assert!(public_host_like("example.com"));
        assert!(public_host_like("a-b.example.co"));
        assert!(!public_host_like("localhost"));
        assert!(!public_host_like("127.0.0.1:8080"));
        assert!(!public_host_like("-a.com"));
        assert!(is_ipv4_like("1.2.3.4"));
        assert!(domain_like("x.y-z"));
        assert!(!domain_like("ab"));
        assert!(!domain_like("A.com"));
    }
}
